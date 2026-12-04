use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::Path,
};

use anyhow::{Context, Result};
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

pub fn load_items(data_dir: &Path) -> Result<ItemsDoc> {
    let path = data_dir.join("items.json");
    let raw = fs::read(&path).with_context(|| format!("read {}", path.display()))?;
    serde_json::from_slice(&raw).with_context(|| format!("parse {}", path.display()))
}

pub fn load_quests(data_dir: &Path) -> Result<QuestsDoc> {
    let path = data_dir.join("quests.json");
    let raw = fs::read(&path).with_context(|| format!("read {}", path.display()))?;
    serde_json::from_slice(&raw).with_context(|| format!("parse {}", path.display()))
}

pub fn collect_icon_ids(items: &ItemsDoc, quests: &QuestsDoc) -> BTreeSet<u32> {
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
    ids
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

        assert_eq!(
            collect_icon_ids(&items, &quests),
            BTreeSet::from([61412, 65002, 71001])
        );
        assert_eq!(collect_portrait_ids(&items), BTreeSet::from([190301]));
        assert_eq!(
            collect_orchestrion_tracks(&items),
            vec![(1, "music/ffxiv/Orchestrion/BGM_ORCH_001.scd".into())]
        );
    }
}
