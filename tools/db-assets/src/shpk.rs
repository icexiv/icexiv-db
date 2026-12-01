use anyhow::{Result, bail};
use icexiv_data::shpk::Shpk;

fn u16_le(bytes: &[u8], offset: usize) -> Result<u16> {
    let b: [u8; 2] = bytes
        .get(offset..offset + 2)
        .ok_or_else(|| anyhow::anyhow!("SHPK truncated at offset {offset}"))?
        .try_into()?;
    Ok(u16::from_le_bytes(b))
}

fn u32_le(bytes: &[u8], offset: usize) -> Result<u32> {
    let b: [u8; 4] = bytes
        .get(offset..offset + 4)
        .ok_or_else(|| anyhow::anyhow!("SHPK truncated at offset {offset}"))?
        .try_into()?;
    Ok(u32::from_le_bytes(b))
}

fn put_u32_le(buf: &mut [u8], offset: usize, value: u32) {
    buf[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
}

/// Canonicalize a DX11 `.shpk` by stripping all shader headers, DX11 shader bytecode,
/// node/pass tables, alias tables, and cluster tables while keeping the header,
/// material parameters, default values, package-level resources, shader keys,
/// subview keys, and string table intact.
pub fn compact_shpk(bytes: &[u8]) -> Result<Vec<u8>> {
    let parsed = Shpk::parse(bytes)?;
    let version = parsed.version();
    let header_size = match version {
        0x0d01 => 84,
        0x0e01 => 88,
        other => bail!("unsupported SHPK version {other:#x}"),
    };

    // Advance past all per-stage shader metadata records to locate material parameters.
    let total_shaders: usize = [24, 28, 72, 76, 80]
        .into_iter()
        .map(|off| u32_le(bytes, off).map(|v| v as usize))
        .collect::<Result<Vec<_>>>()?
        .into_iter()
        .sum();

    let mut pos = header_size;
    for _ in 0..total_shaders {
        let res_count: usize = [8, 10, 12, 14]
            .into_iter()
            .map(|off| u16_le(bytes, pos + off).map(usize::from))
            .collect::<Result<Vec<_>>>()?
            .into_iter()
            .sum();
        pos += 20 + res_count * 16;
    }

    let param_count = usize::from(u16_le(bytes, 36)?);
    let material_size = u32_le(bytes, 32)? as usize;
    let default_flag = u16_le(bytes, 38)?;
    let defaults_len = if default_flag != 0 { material_size } else { 0 };
    let pkg_resources: usize = [40, 44, 46, 48]
        .into_iter()
        .map(|off| u16_le(bytes, off).map(usize::from))
        .collect::<Result<Vec<_>>>()?
        .into_iter()
        .sum();
    let keys_count: usize = [52, 56, 60]
        .into_iter()
        .map(|off| u32_le(bytes, off).map(|v| v as usize))
        .collect::<Result<Vec<_>>>()?
        .into_iter()
        .sum();

    let preserved_len = param_count * 8 + defaults_len + pkg_resources * 16 + keys_count * 8 + 8;
    let preserved = bytes
        .get(pos..pos + preserved_len)
        .ok_or_else(|| anyhow::anyhow!("SHPK preserved metadata slice out of bounds"))?;
    let strings = parsed.strings();

    let names_offset = header_size + preserved.len();
    let total_len = names_offset + strings.len();
    let mut out = Vec::with_capacity(total_len);
    out.extend_from_slice(&bytes[..header_size]);
    out.extend_from_slice(preserved);
    out.extend_from_slice(strings);

    // Zero stripped section counts and rewrite offsets/size.
    put_u32_le(&mut out, 12, u32::try_from(total_len)?);
    put_u32_le(&mut out, 16, u32::try_from(names_offset)?);
    put_u32_le(&mut out, 20, u32::try_from(names_offset)?);
    put_u32_le(&mut out, 24, 0); // vertex shaders
    put_u32_le(&mut out, 28, 0); // pixel shaders
    put_u32_le(&mut out, 64, 0); // nodes
    put_u32_le(&mut out, 68, 0); // aliases
    put_u32_le(&mut out, 72, 0); // hull shaders
    put_u32_le(&mut out, 76, 0); // domain shaders
    put_u32_le(&mut out, 80, 0); // geometry shaders
    if version == 0x0e01 {
        put_u32_le(&mut out, 84, 0); // alias clusters
    }

    // Sanity-check that the compacted package still parses cleanly.
    Shpk::parse(&out)?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use icexiv_data::shpk::{KeyGroup, ResourceKind, Stage};

    /// Build a minimal valid DX11 v0x0e01 SHPK with 1 vertex shader + 1 pixel shader
    /// (with dummy DXBC bytecode), 1 material parameter with defaults, 1 package constant,
    /// 1 material key, 1 node, 1 alias, and a string table.
    fn synthetic_shpk(version: u32) -> Vec<u8> {
        let header_size = if version == 0x0d01 { 84 } else { 88 };
        let names = b"g_MaterialParameter\0g_Sampler0\0";
        // Header placeholder (84 or 88 bytes)
        let mut meta = vec![0u8; header_size];
        meta[0..4].copy_from_slice(b"ShPk");
        put_u32_le(&mut meta, 4, version);
        meta[8..12].copy_from_slice(b"DX11");
        put_u32_le(&mut meta, 24, 1); // 1 VS
        put_u32_le(&mut meta, 28, 1); // 1 PS
        put_u32_le(&mut meta, 32, 16); // material buffer size = 16 bytes
        meta[36..38].copy_from_slice(&1u16.to_le_bytes()); // 1 parameter
        meta[38..40].copy_from_slice(&1u16.to_le_bytes()); // has defaults
        meta[40..42].copy_from_slice(&1u16.to_le_bytes()); // 1 package constant
        put_u32_le(&mut meta, 60, 1); // 1 material key
        put_u32_le(&mut meta, 64, 1); // 1 node
        put_u32_le(&mut meta, 68, 1); // 1 alias

        // Shader code buffer: VS (8-byte prefix + 16-byte dummy DXBC) + PS (12-byte dummy DXBC)
        let mut code = Vec::new();
        let vs_off = code.len() as u32;
        code.extend_from_slice(&[0xAA; 24]); // 8 prefix + 16 bytecode
        let ps_off = code.len() as u32;
        code.extend_from_slice(&[0xBB; 12]);

        // VS record (20 bytes + 1 sampler resource 16 bytes)
        meta.extend_from_slice(&vs_off.to_le_bytes());
        meta.extend_from_slice(&24u32.to_le_bytes());
        meta.extend_from_slice(&0u16.to_le_bytes()); // const
        meta.extend_from_slice(&1u16.to_le_bytes()); // samp
        meta.extend_from_slice(&0u16.to_le_bytes()); // uav
        meta.extend_from_slice(&0u16.to_le_bytes()); // tex
        meta.extend_from_slice(&0u32.to_le_bytes()); // unk
        // 1 sampler resource referencing "g_Sampler0" (offset 20, len 10)
        meta.extend_from_slice(&0x1234u32.to_le_bytes());
        meta.extend_from_slice(&20u32.to_le_bytes());
        meta.extend_from_slice(&10u16.to_le_bytes());
        meta.extend_from_slice(&0u16.to_le_bytes());
        meta.extend_from_slice(&0u16.to_le_bytes());
        meta.extend_from_slice(&0u16.to_le_bytes());

        // PS record (20 bytes, 0 resources)
        meta.extend_from_slice(&ps_off.to_le_bytes());
        meta.extend_from_slice(&12u32.to_le_bytes());
        meta.extend_from_slice(&[0u8; 12]);

        // Material parameter (8 bytes: id, offset=0, size=16)
        meta.extend_from_slice(&0xdead_beefu32.to_le_bytes());
        meta.extend_from_slice(&0u16.to_le_bytes());
        meta.extend_from_slice(&16u16.to_le_bytes());

        // Default values (16 bytes: 4 floats)
        for v in [1.0f32, 0.5, 0.25, 0.0] {
            meta.extend_from_slice(&v.to_le_bytes());
        }

        // Package constant resource referencing "g_MaterialParameter" (offset 0, len 19)
        meta.extend_from_slice(&0x64d1_2851u32.to_le_bytes());
        meta.extend_from_slice(&0u32.to_le_bytes());
        meta.extend_from_slice(&19u16.to_le_bytes());
        meta.extend_from_slice(&0u16.to_le_bytes());
        meta.extend_from_slice(&0u16.to_le_bytes());
        meta.extend_from_slice(&1u16.to_le_bytes());

        // 1 material key (8 bytes: id, default)
        meta.extend_from_slice(&0x1111_2222u32.to_le_bytes());
        meta.extend_from_slice(&0x3333_4444u32.to_le_bytes());

        // Subview defaults (8 bytes)
        meta.extend_from_slice(&1u32.to_le_bytes());
        meta.extend_from_slice(&2u32.to_le_bytes());

        // 1 node: 24-byte header (selector, pass_count=1, 16 pass_indices) + 8 unknown
        // + 1 mat key (4) + 2 subview keys (8) + 1 pass (24)
        meta.extend_from_slice(&0x9999u32.to_le_bytes()); // selector
        meta.extend_from_slice(&1u32.to_le_bytes()); // pass count
        meta.push(0); // pass_indices[0] = 0
        meta.extend_from_slice(&[0xFF; 15]); // pass_indices[1..16] = -1
        meta.extend_from_slice(&[0u8; 8]); // unknown
        meta.extend_from_slice(&0x3333_4444u32.to_le_bytes()); // mat key value
        meta.extend_from_slice(&1u32.to_le_bytes()); // subview 0
        meta.extend_from_slice(&2u32.to_le_bytes()); // subview 1
        // 1 pass (24 bytes): id, vs=0, ps=0, unk[3]
        meta.extend_from_slice(&0u32.to_le_bytes());
        meta.extend_from_slice(&0u32.to_le_bytes());
        meta.extend_from_slice(&0u32.to_le_bytes());
        meta.extend_from_slice(&[0u8; 12]);

        // 1 alias (8 bytes: selector, node_index=0)
        meta.extend_from_slice(&0x8888u32.to_le_bytes());
        meta.extend_from_slice(&0u32.to_le_bytes());

        let shader_off = meta.len();
        let names_off = shader_off + code.len();
        let total = names_off + names.len();
        put_u32_le(&mut meta, 12, total as u32);
        put_u32_le(&mut meta, 16, shader_off as u32);
        put_u32_le(&mut meta, 20, names_off as u32);

        meta.extend_from_slice(&code);
        meta.extend_from_slice(names);
        meta
    }

    #[test]
    fn strips_shaders_and_nodes_while_preserving_material_metadata_and_idempotency() {
        for version in [0x0d01, 0x0e01] {
            let raw = synthetic_shpk(version);
            let compacted = compact_shpk(&raw).expect("compact synthetic SHPK");
            assert!(compacted.len() < raw.len());

            let shpk = Shpk::parse(&compacted).expect("parse compacted SHPK");
            assert_eq!(shpk.version(), version);
            assert_eq!(shpk.shader_count(Stage::Vertex), 0);
            assert_eq!(shpk.shader_count(Stage::Pixel), 0);
            assert_eq!(shpk.node_count(), 0);
            assert_eq!(shpk.alias_count(), 0);
            assert_eq!(shpk.parameter_count(), 1);
            assert_eq!(shpk.material_parameter(0).unwrap().id, 0xdead_beef);
            let floats: Vec<f32> = shpk.default_floats(0).unwrap().unwrap().collect();
            assert_eq!(floats, [1.0, 0.5, 0.25, 0.0]);
            assert_eq!(shpk.resource_count(ResourceKind::Constant), 1);
            assert_eq!(
                shpk.resource(ResourceKind::Constant, 0).unwrap().name,
                b"g_MaterialParameter"
            );
            assert_eq!(shpk.key_count(KeyGroup::Material), 1);
            assert_eq!(shpk.key(KeyGroup::Material, 0).unwrap().id, 0x1111_2222);

            // Compaction is strictly idempotent.
            assert_eq!(compact_shpk(&compacted).unwrap(), compacted);
        }
    }
}
