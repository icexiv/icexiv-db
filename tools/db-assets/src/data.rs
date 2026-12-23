use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
};

use anyhow::{Context, Result};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Deserializer, de};

#[derive(Debug, Deserialize)]
pub struct ItemsDoc {
    pub items: Vec<ItemRecord>,
}

#[derive(Debug, Deserialize)]
pub struct ItemRecord {
    pub id: u32,
    #[serde(default, deserialize_with = "de_opt_u32")]
    pub icon: Option<u32>,
    #[serde(default)]
    pub portrait: Option<BTreeMap<String, Vec<PortraitEntry>>>,
    #[serde(default)]
    pub orchestrion: Option<String>,
    #[serde(default)]
    pub preview: Option<PreviewSpec>,
}

#[derive(Debug, Deserialize)]
pub struct PortraitEntry(
    #[allow(dead_code)] de::IgnoredAny,
    #[allow(dead_code)] de::IgnoredAny,
    #[serde(deserialize_with = "de_opt_u32")] pub Option<u32>,
);

#[derive(Debug, Clone, Deserialize)]
pub struct CharaForm {
    #[serde(rename = "modelChara")]
    pub model_chara: [u32; 4],
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind")]
pub enum PreviewSpec {
    #[serde(rename = "equipment")]
    Equipment {
        slot: u8,
        #[serde(rename = "modelMain", deserialize_with = "de_u64")]
        model_main: u64,
        #[serde(default, rename = "modelSub", deserialize_with = "de_opt_u64")]
        model_sub: Option<u64>,
    },
    #[serde(rename = "facewear")]
    Facewear {
        #[serde(deserialize_with = "de_u64")]
        model: u64,
    },
    #[serde(rename = "weapon")]
    Weapon {
        #[serde(rename = "modelMain", deserialize_with = "de_u64")]
        model_main: u64,
        #[serde(default, rename = "modelSub", deserialize_with = "de_opt_u64")]
        model_sub: Option<u64>,
    },
    #[serde(rename = "heldProp")]
    HeldProp {
        #[serde(rename = "modelMain", deserialize_with = "de_u64")]
        model_main: u64,
    },
    #[serde(rename = "mount")]
    Mount {
        #[serde(rename = "modelChara")]
        model_chara: [u32; 4],
        #[serde(default)]
        forms: Vec<CharaForm>,
    },
    #[serde(rename = "companion")]
    Companion {
        #[serde(rename = "modelChara")]
        model_chara: [u32; 4],
        #[serde(default)]
        forms: Vec<CharaForm>,
    },
    #[serde(rename = "ornament")]
    Ornament {
        #[serde(rename = "modelChara")]
        model_chara: [u32; 4],
        #[serde(default)]
        forms: Vec<CharaForm>,
    },
    #[serde(rename = "barding")]
    Barding { parts: [u64; 3] },
    #[serde(rename = "indoor")]
    Indoor {
        #[serde(rename = "housingKey")]
        housing_key: u32,
        #[serde(default, rename = "housingKeys")]
        housing_keys: Vec<u32>,
    },
    #[serde(rename = "outdoor")]
    Outdoor {
        #[serde(rename = "housingKey")]
        housing_key: u32,
        #[serde(default, rename = "housingKeys")]
        housing_keys: Vec<u32>,
    },
    #[serde(rename = "customize")]
    Customize {
        #[serde(rename = "featureKind")]
        feature_kind: String,
        #[serde(rename = "featureId")]
        feature_id: u32,
        #[serde(default, rename = "featureIds")]
        feature_ids: Vec<u32>,
    },
    #[serde(rename = "emote")]
    Emote {},
    #[serde(rename = "outfit")]
    Outfit {},
}

#[derive(Debug, Deserialize)]
pub struct QuestsDoc {
    #[serde(default)]
    pub genres: BTreeMap<String, GenreRecord>,
    #[serde(default)]
    pub quests: Vec<QuestRecord>,
}

#[derive(Debug, Deserialize)]
pub struct GenreRecord {
    #[serde(default, deserialize_with = "de_opt_u32")]
    pub icon: Option<u32>,
}

#[derive(Debug, Deserialize)]
pub struct QuestRecord {
    #[serde(default, deserialize_with = "de_opt_u32")]
    pub icon: Option<u32>,
}

fn open_db(data_dir: &Path) -> Result<Connection> {
    let path = data_dir.join("icexiv.sqlite");
    Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .with_context(|| format!("open {}", path.display()))
}

pub fn load_items(data_dir: &Path) -> Result<ItemsDoc> {
    let conn = open_db(data_dir)?;
    let mut stmt = conn.prepare(
        "SELECT id, icon, portrait_json, orchestrion, preview_json FROM items ORDER BY id",
    )?;
    let rows = stmt.query_map([], |row| {
        let id: u32 = row.get(0)?;
        let icon: u32 = row.get(1)?;
        let portrait_json: Option<String> = row.get(2)?;
        let orchestrion: Option<String> = row.get(3)?;
        let preview_json: Option<String> = row.get(4)?;
        Ok((id, icon, portrait_json, orchestrion, preview_json))
    })?;

    let mut items = Vec::new();
    for row in rows {
        let (id, icon, portrait_json, orchestrion, preview_json) = row?;
        let portrait = match portrait_json {
            Some(raw) => Some(
                serde_json::from_str(&raw)
                    .with_context(|| format!("parse portrait_json for item {id}"))?,
            ),
            None => None,
        };
        let preview = match preview_json {
            Some(raw) => Some(
                serde_json::from_str(&raw)
                    .with_context(|| format!("parse preview_json for item {id}"))?,
            ),
            None => None,
        };
        items.push(ItemRecord {
            id,
            icon: if icon > 0 { Some(icon) } else { None },
            portrait,
            orchestrion,
            preview,
        });
    }
    Ok(ItemsDoc { items })
}

pub fn load_quests(data_dir: &Path) -> Result<QuestsDoc> {
    let conn = open_db(data_dir)?;
    let mut genre_stmt =
        conn.prepare("SELECT id, value_json FROM lookups WHERE kind = 'quest_genres'")?;
    let mut genres = BTreeMap::new();
    for row in genre_stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        let (id, value_json) = row?;
        let genre: GenreRecord = serde_json::from_str(&value_json)
            .with_context(|| format!("parse quest_genres lookup {id}"))?;
        genres.insert(id, genre);
    }

    let mut quest_stmt = conn.prepare("SELECT icon FROM quests ORDER BY id")?;
    let mut quests = Vec::new();
    for row in quest_stmt.query_map([], |r| r.get::<_, u32>(0))? {
        let icon = row?;
        quests.push(QuestRecord {
            icon: if icon > 0 { Some(icon) } else { None },
        });
    }
    Ok(QuestsDoc { genres, quests })
}

pub fn load_emote_icons(data_dir: &Path) -> Result<BTreeSet<u32>> {
    let conn = open_db(data_dir)?;
    let has_emotes: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'emotes')",
        [],
        |row| row.get(0),
    )?;
    if !has_emotes {
        return Ok(BTreeSet::new());
    }
    let mut stmt = conn.prepare("SELECT DISTINCT icon FROM emotes WHERE icon > 0 ORDER BY icon")?;
    let mut ids = BTreeSet::new();
    for row in stmt.query_map([], |r| r.get::<_, u32>(0))? {
        let icon = row?;
        if icon > 0 {
            ids.insert(icon);
        }
    }
    Ok(ids)
}

pub fn load_leve_icons(data_dir: &Path) -> Result<BTreeSet<u32>> {
    let conn = open_db(data_dir)?;
    let has_leves: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'leves')",
        [],
        |row| row.get(0),
    )?;
    let mut ids = BTreeSet::new();
    if has_leves {
        let mut col_stmt = conn.prepare("PRAGMA table_info(leves)")?;
        let mut has_vfx_cols = false;
        for row in col_stmt.query_map([], |r| r.get::<_, String>(1))? {
            if row? == "vfx_icon" {
                has_vfx_cols = true;
                break;
            }
        }
        if has_vfx_cols {
            let mut stmt = conn.prepare(
                "SELECT vfx_icon, frame_icon, city_icon FROM leves",
            )?;
            for row in stmt.query_map([], |r| {
                Ok((r.get::<_, u32>(0)?, r.get::<_, u32>(1)?, r.get::<_, u32>(2)?))
            })? {
                let (vfx, frame, city) = row?;
                if vfx > 0 {
                    ids.insert(vfx);
                }
                if frame > 0 {
                    ids.insert(frame);
                }
                if city > 0 {
                    ids.insert(city);
                }
            }
        }
    }

    let has_lookups: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'lookups')",
        [],
        |row| row.get(0),
    )?;
    if has_lookups {
        let mut stmt = conn.prepare(
            "SELECT id, value_json FROM lookups WHERE kind = 'leve_assignment_types'",
        )?;
        for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
            let (id, value_json) = row?;
            let rec: GenreRecord = serde_json::from_str(&value_json)
                .with_context(|| format!("parse leve_assignment_types lookup {id}"))?;
            if let Some(icon) = rec.icon.filter(|&v| v > 0) {
                ids.insert(icon);
            }
        }
    }
    Ok(ids)
}

pub fn collect_icon_ids(
    items: &ItemsDoc,
    quests: &QuestsDoc,
    emote_icons: &BTreeSet<u32>,
    leve_icons: &BTreeSet<u32>,
) -> BTreeSet<u32> {
    let mut ids = BTreeSet::new();
    for item in &items.items {
        if let Some(id) = item.icon.filter(|&id| id > 0) {
            ids.insert(id);
        }
    }
    for quest in &quests.quests {
        if let Some(id) = quest.icon.filter(|&id| id > 0) {
            ids.insert(id);
        }
    }
    for genre in quests.genres.values() {
        if let Some(id) = genre.icon.filter(|&id| id > 0) {
            ids.insert(id);
        }
    }
    for &id in emote_icons {
        if id > 0 {
            ids.insert(id);
        }
    }
    for &id in leve_icons {
        if id > 0 {
            ids.insert(id);
        }
    }
    // Always include Aetheryte, Aethernet, Map Flag, and 8 Crafter ClassJob icons.
    ids.insert(60453);
    ids.insert(60430);
    ids.insert(60561);
    for craft_icon in 62108..=62115 {
        ids.insert(craft_icon);
    }
    ids
}

#[derive(Debug, Clone)]
pub struct NpcArmorPiece {
    pub slot: u8,
    pub model_raw: u64,
}

#[derive(Debug, Clone)]
pub struct NpcRecord {
    #[allow(dead_code)]
    pub id: u32,
    pub is_humanoid: bool,
    pub model_chara: Option<[u32; 4]>,
    pub customize: Option<[u8; 26]>,
    pub equipment: Vec<NpcArmorPiece>,
    pub weapons: Vec<u64>,
}

fn pack_weapon_quad(raw: &str) -> u64 {
    let mut parts = [0u64; 4];
    for (i, token) in raw.split(',').take(4).enumerate() {
        parts[i] = token.trim().parse::<u64>().unwrap_or(0) & 0xFFFF;
    }
    parts[0] | (parts[1] << 16) | (parts[2] << 32) | (parts[3] << 48)
}

pub fn load_npcs(data_dir: &Path) -> Result<Vec<NpcRecord>> {
    let conn = open_db(data_dir)?;
    let has_npcs: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'npcs')",
        [],
        |row| row.get(0),
    )?;
    if !has_npcs {
        return Ok(Vec::new());
    }
    let mut stmt = conn.prepare(
        "SELECT id, flags, model_chara_json, customize_json, equip_json FROM npcs ORDER BY id",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, u32>(0)?,
            row.get::<_, u32>(1)?,
            row.get::<_, Option<String>>(2)?,
            row.get::<_, Option<String>>(3)?,
            row.get::<_, Option<String>>(4)?,
        ))
    })?;

    const ARMOR_KEYS: &[(&str, u8)] = &[
        ("head", 3),
        ("body", 4),
        ("hands", 5),
        ("legs", 7),
        ("feet", 8),
        ("ears", 9),
        ("neck", 10),
        ("wrists", 11),
        ("rightRing", 12),
        ("leftRing", 12),
    ];

    let mut out = Vec::new();
    for row in rows {
        let (id, flags, mc_json, cust_json, eq_json) = row?;
        let model_chara = match mc_json {
            Some(raw) => serde_json::from_str::<[u32; 4]>(&raw).ok(),
            None => None,
        };
        let customize = match cust_json {
            Some(raw) => serde_json::from_str::<Vec<u8>>(&raw)
                .ok()
                .and_then(|v| <[u8; 26]>::try_from(v).ok()),
            None => None,
        };
        let mut equipment = Vec::new();
        let mut weapons = Vec::new();
        if let Some(raw) = eq_json
            && let Ok(serde_json::Value::Object(map)) = serde_json::from_str::<serde_json::Value>(&raw)
        {
            for key in ["mainHand", "offHand"] {
                if let Some(model_str) = map
                    .get(key)
                    .and_then(|v| v.get("model"))
                    .and_then(|v| v.as_str())
                {
                    let packed = pack_weapon_quad(model_str);
                    if (packed & 0xFFFF) > 0 {
                        weapons.push(packed);
                    }
                }
            }
            for &(key, slot) in ARMOR_KEYS {
                if let Some(obj) = map.get(key).and_then(|v| v.as_object()) {
                    let mid = obj.get("modelId").and_then(|v| v.as_u64()).unwrap_or(0) & 0xFFFF;
                    let var = obj.get("variant").and_then(|v| v.as_u64()).unwrap_or(0) & 0xFFFF;
                    if mid > 0 && mid != 65535 && mid != 9903 {
                        equipment.push(NpcArmorPiece {
                            slot,
                            model_raw: mid | (var << 16),
                        });
                    }
                }
            }
        }
        out.push(NpcRecord {
            id,
            is_humanoid: (flags & 32) != 0,
            model_chara,
            customize,
            equipment,
            weapons,
        });
    }
    Ok(out)
}

pub fn load_map_tex_ids(data_dir: &Path) -> Result<BTreeSet<String>> {
    let conn = open_db(data_dir)?;
    let has_maps: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'maps')",
        [],
        |row| row.get(0),
    )?;
    if !has_maps {
        return Ok(BTreeSet::new());
    }
    let mut stmt = conn.prepare("SELECT DISTINCT tex_id FROM maps WHERE tex_id != '' ORDER BY tex_id")?;
    let mut out = BTreeSet::new();
    for row in stmt.query_map([], |r| r.get::<_, String>(0))? {
        let tex_id = row?;
        if !tex_id.is_empty() && tex_id != "default/00" {
            out.insert(tex_id);
        }
    }
    Ok(out)
}

pub fn collect_portrait_ids(items: &ItemsDoc) -> BTreeSet<u32> {
    let mut ids = BTreeSet::new();
    for item in &items.items {
        if let Some(groups) = &item.portrait {
            for rows in groups.values() {
                for row in rows {
                    if let Some(id) = row.2.filter(|&id| id > 0) {
                        ids.insert(id);
                    }
                }
            }
        }
    }
    ids
}

pub fn collect_orchestrion_tracks(items: &ItemsDoc) -> Vec<(u32, String)> {
    items
        .items
        .iter()
        .filter_map(|item| {
            item.orchestrion
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(|path| (item.id, path.to_owned()))
        })
        .collect()
}

fn de_u64<'de, D>(deserializer: D) -> std::result::Result<u64, D::Error>
where
    D: Deserializer<'de>,
{
    struct U64Visitor;
    impl de::Visitor<'_> for U64Visitor {
        type Value = u64;
        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("an unsigned integer or decimal string")
        }
        fn visit_u64<E: de::Error>(self, v: u64) -> std::result::Result<u64, E> {
            Ok(v)
        }
        fn visit_str<E: de::Error>(self, v: &str) -> std::result::Result<u64, E> {
            v.trim().parse::<u64>().map_err(E::custom)
        }
    }
    deserializer.deserialize_any(U64Visitor)
}

fn de_opt_u64<'de, D>(deserializer: D) -> std::result::Result<Option<u64>, D::Error>
where
    D: Deserializer<'de>,
{
    struct OptU64Visitor;
    impl<'de> de::Visitor<'de> for OptU64Visitor {
        type Value = Option<u64>;
        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("null, an unsigned integer, or a decimal string")
        }
        fn visit_none<E: de::Error>(self) -> std::result::Result<Option<u64>, E> {
            Ok(None)
        }
        fn visit_unit<E: de::Error>(self) -> std::result::Result<Option<u64>, E> {
            Ok(None)
        }
        fn visit_u64<E: de::Error>(self, v: u64) -> std::result::Result<Option<u64>, E> {
            Ok(Some(v))
        }
        fn visit_str<E: de::Error>(self, v: &str) -> std::result::Result<Option<u64>, E> {
            let s = v.trim();
            if s.is_empty() {
                Ok(None)
            } else {
                s.parse::<u64>().map(Some).map_err(E::custom)
            }
        }
    }
    deserializer.deserialize_any(OptU64Visitor)
}

fn de_opt_u32<'de, D>(deserializer: D) -> std::result::Result<Option<u32>, D::Error>
where
    D: Deserializer<'de>,
{
    de_opt_u64(deserializer)?
        .map(|v| u32::try_from(v).map_err(de::Error::custom))
        .transpose()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_items_and_quests_schemas_and_deduplicates_media_ids() {
        let items: ItemsDoc = serde_json::from_str(
            r#"{
                "items": [
                    {
                        "id": 1,
                        "icon": 65002,
                        "portrait": {
                            "肖像": [["背景", "骑士", 190301], ["装饰框", "空", 0]]
                        },
                        "orchestrion": "music/ffxiv/Orchestrion/BGM_ORCH_001.scd",
                        "preview": {"kind": "weapon", "slot": 1, "modelMain": "17179934921"}
                    },
                    {
                        "id": 2,
                        "icon": 0,
                        "preview": {"kind": "customize", "featureKind": "hairstyle", "featureId": 129, "featureIds": [129, 130]}
                    },
                    {
                        "id": 3,
                        "preview": {"kind": "outfit", "itemIds": [1, 2]}
                    }
                ]
            }"#,
        )
        .unwrap();
        let quests: QuestsDoc = serde_json::from_str(
            r#"{
                "genres": {"1": {"icon": "61412"}, "2": {"icon": ""}},
                "quests": [{"icon": 0}, {"icon": 65002}, {"icon": 71001}]
            }"#,
        )
        .unwrap();

        let emote_icons = BTreeSet::from([246201, 0]);
        let leve_icons = BTreeSet::from([80005, 80017, 80033, 62508, 0]);
        assert_eq!(
            collect_icon_ids(&items, &quests, &emote_icons, &leve_icons),
            BTreeSet::from([
                60430, 60453, 60561, 61412, 62108, 62109, 62110, 62111, 62112, 62113, 62114,
                62115, 62508, 65002, 71001, 80005, 80017, 80033, 246201,
            ])
        );
        assert_eq!(collect_portrait_ids(&items), BTreeSet::from([190301]));
        assert_eq!(
            collect_orchestrion_tracks(&items),
            vec![(1, "music/ffxiv/Orchestrion/BGM_ORCH_001.scd".into())]
        );
    }

    #[test]
    fn loads_items_and_quests_from_sqlite() {
        let dir = tempfile::tempdir().unwrap();
        let db = Connection::open(dir.path().join("icexiv.sqlite")).unwrap();
        db.execute_batch(
            "CREATE TABLE lookups (kind TEXT, id TEXT, value_json TEXT);
             CREATE TABLE items (id INTEGER PRIMARY KEY, icon INTEGER, portrait_json TEXT, orchestrion TEXT, preview_json TEXT);
             CREATE TABLE quests (id INTEGER PRIMARY KEY, icon INTEGER);
             CREATE TABLE emotes (id INTEGER PRIMARY KEY, icon INTEGER);
             CREATE TABLE leves (id INTEGER PRIMARY KEY, vfx_icon INTEGER, frame_icon INTEGER, city_icon INTEGER, issuer_icon INTEGER);
             CREATE TABLE maps (id INTEGER PRIMARY KEY, tex_id TEXT);
             INSERT INTO lookups VALUES ('quest_genres', '1', '{\"name\":\"主线\",\"category\":1,\"icon\":61412}');
             INSERT INTO lookups VALUES ('leve_assignment_types', '11', '{\"name\":\"炼金术士\",\"icon\":62508,\"category\":\"craft\"}');
             INSERT INTO items VALUES (1, 65002, '{\"肖像\":[[\"背景\",\"骑士\",190301]]}', 'music/ffxiv/Orchestrion/BGM_ORCH_001.scd', '{\"kind\":\"weapon\",\"slot\":1,\"modelMain\":\"17179934921\"}');
             INSERT INTO quests VALUES (65537, 71001);
             INSERT INTO emotes VALUES (1, 246201), (2, 0), (158, 246315);
             INSERT INTO leves VALUES (1635, 80033, 80005, 80017, 110135);
             INSERT INTO maps VALUES (2, 'f1t1/00'), (3, 'default/00'), (4, '');",
        )
        .unwrap();
        drop(db);

        let items = load_items(dir.path()).unwrap();
        let quests = load_quests(dir.path()).unwrap();
        let emote_icons = load_emote_icons(dir.path()).unwrap();
        let leve_icons = load_leve_icons(dir.path()).unwrap();
        let maps = load_map_tex_ids(dir.path()).unwrap();
        assert_eq!(maps, BTreeSet::from(["f1t1/00".to_string()]));
        assert_eq!(emote_icons, BTreeSet::from([246201, 246315]));
        assert_eq!(leve_icons, BTreeSet::from([62508, 80005, 80017, 80033]));
        assert_eq!(
            collect_icon_ids(&items, &quests, &emote_icons, &leve_icons),
            BTreeSet::from([
                60430, 60453, 60561, 61412, 62108, 62109, 62110, 62111, 62112, 62113, 62114,
                62115, 62508, 65002, 71001, 80005, 80017, 80033, 246201, 246315,
            ])
        );
        assert_eq!(collect_portrait_ids(&items), BTreeSet::from([190301]));
        assert_eq!(
            collect_orchestrion_tracks(&items),
            vec![(1, "music/ffxiv/Orchestrion/BGM_ORCH_001.scd".into())]
        );
    }
}
