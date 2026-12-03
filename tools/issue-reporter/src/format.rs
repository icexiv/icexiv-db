use anyhow::{Result, bail};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

const MAX_ISSUE_BODY_CHARS: usize = 60_000;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueSubmission {
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub item_title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub images: Vec<crate::tos::ImageAttachment>,
    pub report: Value,
}

#[derive(Debug, Clone)]
pub struct FormattedIssue {
    pub title: String,
    pub body: String,
    pub category_label: &'static str,
    pub fingerprint: String,
}

pub fn category_info(raw: &str) -> (&'static str, &'static str) {
    match raw.trim() {
        "model" | "mesh_attachment" => ("模型", "model"),
        "dye" | "material_dye" => ("染色", "dye"),
        "vfx" => ("特效", "vfx"),
        "animation" | "animation_vfx" => ("动作", "animation"),
        "performance" => ("性能", "performance"),
        "feature" => ("功能", "feature"),
        _ => ("其它", "other"),
    }
}

/// Sanitize untrusted prose for GitHub Markdown: neutralizes HTML tags, control chars, and @mentions.
pub fn sanitize_prose(input: &str, max_chars: usize) -> String {
    let mut out = String::with_capacity(input.len().min(max_chars));
    for ch in input.chars().take(max_chars) {
        match ch {
            '\0'..='\x08' | '\x0b' | '\x0c' | '\x0e'..='\x1f' | '\x7f' => {}
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '@' => out.push_str("@\u{200b}"),
            _ => out.push(ch),
        }
    }
    out.trim().to_string()
}

/// Sanitize a single-line plain field (used in titles and Markdown table cells).
fn sanitize_inline(input: &str, max_chars: usize) -> String {
    let mut out = String::new();
    for ch in input.chars() {
        if out.chars().count() >= max_chars {
            break;
        }
        match ch {
            '\r' | '\n' | '\t' => out.push(' '),
            '\0'..='\x1f' | '\x7f' => {}
            '|' => out.push_str("\\|"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '@' => out.push_str("@\u{200b}"),
            '`' => out.push('\''),
            _ => out.push(ch),
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Wrap `content` in a Markdown fenced code block whose fence is strictly longer than any backtick run inside `content`.
pub fn fenced_block(lang: &str, content: &str) -> String {
    let mut max_run = 0usize;
    let mut cur = 0usize;
    for b in content.bytes() {
        if b == b'`' {
            cur += 1;
            max_run = max_run.max(cur);
        } else {
            cur = 0;
        }
    }
    let fence_len = max_run.max(2) + 1;
    let fence = "`".repeat(fence_len);
    format!("{fence}{lang}\n{content}\n{fence}")
}

fn str_at<'a>(v: &'a Value, pointer: &str) -> Option<&'a str> {
    v.pointer(pointer)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn i64_at(v: &Value, pointer: &str) -> Option<i64> {
    v.pointer(pointer).and_then(Value::as_i64)
}

fn f64_at(v: &Value, pointer: &str) -> Option<f64> {
    v.pointer(pointer).and_then(Value::as_f64)
}

fn bool_at(v: &Value, pointer: &str) -> Option<bool> {
    v.pointer(pointer).and_then(Value::as_bool)
}

fn format_bytes(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = 1024.0 * 1024.0;
    let b = bytes as f64;
    if bytes < 1024 {
        format!("{bytes} B")
    } else if b < MB {
        format!("{:.1} KB", b / KB)
    } else {
        format!("{:.2} MB", b / MB)
    }
}

pub fn compute_fingerprint(sub: &IssueSubmission) -> String {
    let (_, cat_key) = category_info(&sub.category);
    let spec = sub.report.get("itemSpec").unwrap_or(&Value::Null);
    let kind = str_at(spec, "/kind").unwrap_or("unknown");
    let item_id = i64_at(spec, "/itemId")
        .or_else(|| i64_at(spec, "/emote").or_else(|| i64_at(spec, "/customize")));
    let captured_err = str_at(&sub.report, "/error")
        .or_else(|| str_at(&sub.report, "/renderer/deviceLoss"))
        .or_else(|| str_at(&sub.report, "/renderer/lastError/message"))
        .unwrap_or("");
    let clean_desc = sanitize_prose(&sub.description, 200);

    let mut hasher = Sha256::new();
    hasher.update(cat_key.as_bytes());
    hasher.update(b"|");
    hasher.update(kind.as_bytes());
    hasher.update(b"|");
    if let Some(id) = item_id {
        hasher.update(id.to_string().as_bytes());
    }
    hasher.update(b"|");
    hasher.update(captured_err.as_bytes());
    hasher.update(b"|");
    hasher.update(clean_desc.as_bytes());
    hex::encode(&hasher.finalize()[..8])
}

pub fn format_submission(sub: &IssueSubmission, image_urls: &[String]) -> Result<FormattedIssue> {
    if !sub.report.is_object() {
        bail!("诊断报告 report 必须是 JSON 对象");
    }

    let (cat_zh, cat_key) = category_info(&sub.category);
    let clean_desc = sanitize_prose(&sub.description, 2000);
    let captured_err = str_at(&sub.report, "/error")
        .or_else(|| str_at(&sub.report, "/renderer/deviceLoss"))
        .or_else(|| str_at(&sub.report, "/renderer/lastError/message"))
        .unwrap_or("");

    if clean_desc.chars().count() < 2
        && captured_err.is_empty()
        && sub.images.is_empty()
        && image_urls.is_empty()
    {
        bail!("请简要描述问题现象或附上截图后再上报");
    }

    let spec = sub.report.get("itemSpec").unwrap_or(&Value::Null);
    let kind = str_at(spec, "/kind").unwrap_or("unknown");
    let item_id = i64_at(spec, "/itemId")
        .or_else(|| i64_at(spec, "/emote"))
        .or_else(|| i64_at(spec, "/customize"));

    let clean_item_title = sanitize_inline(&sub.item_title, 60);
    let target_tag = match (clean_item_title.is_empty(), item_id) {
        (false, Some(id)) => format!("{clean_item_title} (#{id} · {kind})"),
        (false, None) => format!("{clean_item_title} ({kind})"),
        (true, Some(id)) => format!("#{id} ({kind})"),
        (true, None) => kind.to_string(),
    };
    let mut title = format!("[Renderer/{cat_zh}] {target_tag}");
    if title.chars().count() > 140 {
        title = title.chars().take(139).collect::<String>() + "…";
    }

    let fingerprint = compute_fingerprint(sub);

    let mut body = String::with_capacity(8192);
    body.push_str("### 问题描述\n\n");
    if !clean_desc.is_empty() {
        for line in clean_desc.lines() {
            body.push_str("> ");
            body.push_str(line);
            body.push('\n');
        }
        body.push('\n');
    } else {
        body.push_str("_（用户未填写额外文字说明）_\n\n");
    }

    if !captured_err.is_empty() {
        body.push_str(&format!(
            "**捕获异常**：`{}`\n\n",
            sanitize_inline(captured_err, 300)
        ));
    }

    if !image_urls.is_empty() {
        body.push_str("### 现场截图\n\n");
        for (idx, url) in image_urls.iter().enumerate() {
            body.push_str(&format!(
                "![附图 {}]({})\n\n",
                idx + 1,
                sanitize_inline(url, 300)
            ));
        }
    }

    // Summary table
    body.push_str("### 现场环境与模型摘要\n\n");
    body.push_str("| 维度 | 详情 |\n| :--- | :--- |\n");

    if let Some(url) = str_at(&sub.report, "/pageUrl") {
        let safe_url = sanitize_inline(url, 240);
        body.push_str(&format!("| **页面地址** | {safe_url} |\n"));
    }

    let mut spec_parts = vec![format!("`{}`", sanitize_inline(kind, 32))];
    if let Some(id) = item_id {
        spec_parts.push(format!("`#{id}`"));
    }
    if let Some(m) = str_at(spec, "/modelMain") {
        spec_parts.push(format!("`modelMain={}`", sanitize_inline(m, 32)));
    }
    if let Some(m) = str_at(spec, "/modelSub") {
        spec_parts.push(format!("`modelSub={}`", sanitize_inline(m, 32)));
    }
    if let Some(slot) = i64_at(spec, "/slot") {
        spec_parts.push(format!("`slot={slot}`"));
    }
    body.push_str(&format!("| **预览目标** | {} |\n", spec_parts.join(" · ")));

    if let Some(ui) = sub.report.get("uiState").filter(|v| v.is_object()) {
        let mut ui_parts = Vec::new();
        if let Some(mode) = str_at(ui, "/mode") {
            ui_parts.push(format!("`mode={}`", sanitize_inline(mode, 24)));
        }
        if let Some(race) = str_at(ui, "/race") {
            let gender = i64_at(ui, "/gender").unwrap_or(0);
            ui_parts.push(format!("角色 `{}-{gender}`", sanitize_inline(race, 8)));
        }
        if let Some(stains) = ui.get("stainIds").and_then(Value::as_array) {
            let ids: Vec<String> = stains
                .iter()
                .filter_map(Value::as_i64)
                .map(|n| n.to_string())
                .collect();
            if !ids.is_empty() {
                ui_parts.push(format!("染色 `[{}]`", ids.join(", ")));
            }
        }
        if let Some(sub_idx) = i64_at(ui, "/subIndex")
            && sub_idx > 0
        {
            ui_parts.push(format!("形态 `#{sub_idx}`"));
        }
        if !ui_parts.is_empty() {
            body.push_str(&format!("| **交互状态** | {} |\n", ui_parts.join(" · ")));
        }
    }

    let env_summary = str_at(&sub.report, "/environment/summary").unwrap_or("未知");
    let platform = str_at(&sub.report, "/environment/platform").unwrap_or("");
    let px_w = i64_at(&sub.report, "/environment/canvas/pixelWidth").unwrap_or(0);
    let px_h = i64_at(&sub.report, "/environment/canvas/pixelHeight").unwrap_or(0);
    let dpr = f64_at(&sub.report, "/environment/canvas/dpr").unwrap_or(1.0);
    let canvas_desc = if px_w > 0 && px_h > 0 {
        format!(" · 画布 `{px_w}×{px_h}` (DPR `{dpr:.2}`)")
    } else {
        format!(" · DPR `{dpr:.2}`")
    };
    body.push_str(&format!(
        "| **浏览器与系统** | {} ({}){} |\n",
        sanitize_inline(env_summary, 80),
        sanitize_inline(platform, 40),
        canvas_desc
    ));

    // GPU description (prefer live WASM wgpu AdapterInfo, fallback to browser navigator.gpu / WebGL hint)
    let gpu_cell = if let Some(wgpu_name) = str_at(&sub.report, "/renderer/gpu/adapter/name") {
        let dev_type = str_at(&sub.report, "/renderer/gpu/adapter/deviceType").unwrap_or("");
        let backend = str_at(&sub.report, "/renderer/gpu/adapter/backend").unwrap_or("");
        let bc = bool_at(&sub.report, "/renderer/gpu/bcCompression")
            .map(|b| if b { "BC:✓" } else { "BC:—" })
            .unwrap_or("");
        let fmt = str_at(&sub.report, "/renderer/gpu/surfaceFormat").unwrap_or("");
        format!(
            "`{}` (`{}` · `{}`) · {} · `{}`",
            sanitize_inline(wgpu_name, 80),
            sanitize_inline(dev_type, 24),
            sanitize_inline(backend, 24),
            bc,
            sanitize_inline(fmt, 28),
        )
    } else {
        let webgpu_avail = bool_at(&sub.report, "/environment/webgpu/available").unwrap_or(false);
        let desc = str_at(&sub.report, "/environment/webgpu/info/description")
            .or_else(|| str_at(&sub.report, "/environment/webgpu/info/device"))
            .or_else(|| str_at(&sub.report, "/environment/webgpu/info/vendor"))
            .unwrap_or(if webgpu_avail {
                "WebGPU 可用"
            } else {
                "WebGPU 不可用"
            });
        let webgl = str_at(&sub.report, "/environment/webglHint/renderer").unwrap_or("");
        if webgl.is_empty() {
            format!("`{}`", sanitize_inline(desc, 100))
        } else {
            format!(
                "`{}` · WebGL: `{}`",
                sanitize_inline(desc, 80),
                sanitize_inline(webgl, 100)
            )
        }
    };
    body.push_str(&format!("| **图形硬件** | {gpu_cell} |\n"));

    // SDK & VFS summary
    let sdk_rev = str_at(&sub.report, "/environment/sdkRev").unwrap_or("unknown");
    let game_ver = str_at(&sub.report, "/environment/vfs/manifestMeta/gameVersion").unwrap_or("—");
    let vfs_root = str_at(&sub.report, "/environment/vfs/vfsRoot")
        .map(|s| &s[..s.len().min(12)])
        .unwrap_or("—");
    let loaded_cnt = i64_at(&sub.report, "/files/loadedCount").unwrap_or(0);
    let absent_cnt = i64_at(&sub.report, "/files/absentProbeCount").unwrap_or(0);
    let total_bytes = i64_at(&sub.report, "/files/totalBytes").unwrap_or(0).max(0) as u64;
    body.push_str(&format!(
        "| **引擎与 VFS** | SDK `{}` · 客户端 `{}` · VFS `{}` · 已加载 `{loaded_cnt}` 文件 (`{}`) · 未命中探测 `{absent_cnt}` |\n",
        sanitize_inline(sdk_rev, 24),
        sanitize_inline(game_ver, 32),
        sanitize_inline(vfs_root, 16),
        format_bytes(total_bytes),
    ));

    // Timings if present
    let mut timing_parts = Vec::new();
    for (k, lbl) in [
        ("/timingsMs/sdkImportMs", "SDK"),
        ("/timingsMs/metaLoadMs", "元数据"),
        ("/timingsMs/sceneBuildMs", "组图"),
        ("/timingsMs/sceneLoadMs", "引擎装配"),
    ] {
        if let Some(ms) = f64_at(&sub.report, k) {
            timing_parts.push(format!("{lbl} `{ms:.1}ms`"));
        }
    }
    if !timing_parts.is_empty() {
        body.push_str(&format!(
            "| **阶段耗时** | {} |\n",
            timing_parts.join(" · ")
        ));
    }
    body.push('\n');

    // Warnings / Uncaptured GPU Errors / Panics
    let mut alerts = Vec::new();
    if let Some(arr) = sub
        .report
        .pointer("/sceneControls/warnings")
        .and_then(Value::as_array)
    {
        for w in arr.iter().filter_map(Value::as_str).take(20) {
            alerts.push(format!("- `[warning]` {}", sanitize_inline(w, 300)));
        }
    }
    if let Some(arr) = sub
        .report
        .pointer("/renderer/gpu/uncapturedErrors")
        .and_then(Value::as_array)
    {
        for e in arr.iter().filter_map(Value::as_str).take(20) {
            alerts.push(format!("- `[wgpu-error]` {}", sanitize_inline(e, 300)));
        }
    }
    if let Some(arr) = sub
        .report
        .pointer("/renderer/gpu/panics")
        .and_then(Value::as_array)
    {
        for p in arr.iter().filter_map(Value::as_str).take(10) {
            alerts.push(format!("- `[wasm-panic]` {}", sanitize_inline(p, 300)));
        }
    }
    if !alerts.is_empty() {
        body.push_str("### 告警与底层错误\n\n");
        body.push_str(&alerts.join("\n"));
        body.push_str("\n\n");
    }

    // Collapsible 1: Renderer Timeline Logs
    if let Some(logs) = sub
        .report
        .pointer("/renderer/logs")
        .and_then(Value::as_array)
        && !logs.is_empty()
    {
        let mut log_text = String::new();
        for entry in logs.iter().take(300) {
            let t = entry.get("t").and_then(Value::as_f64).unwrap_or(0.0);
            let src = entry.get("source").and_then(Value::as_str).unwrap_or("?");
            let lvl = entry.get("level").and_then(Value::as_str).unwrap_or("info");
            let msg = entry.get("message").and_then(Value::as_str).unwrap_or("");
            let clean_msg: String = msg.chars().filter(|c| *c != '\r').take(500).collect();
            log_text.push_str(&format!("[+{t:7.1}ms] [{src}/{lvl}] {clean_msg}\n"));
        }
        body.push_str(&format!(
            "<details>\n<summary>渲染器时间线日志 ({} 条)</summary>\n\n{}\n\n</details>\n\n",
            logs.len(),
            fenced_block("text", log_text.trim_end())
        ));
    }

    // Collapsible 2: Failed / Absent VFS Probes
    let failed_arr = sub
        .report
        .pointer("/files/failed")
        .and_then(Value::as_array);
    let absent_arr = sub
        .report
        .pointer("/files/absentProbes")
        .and_then(Value::as_array);
    let f_len = failed_arr.map_or(0, Vec::len);
    let a_len = absent_arr.map_or(0, Vec::len);
    if f_len > 0 || a_len > 0 {
        let mut lines = String::new();
        if let Some(arr) = failed_arr {
            for item in arr.iter().take(50) {
                let p = item.get("path").and_then(Value::as_str).unwrap_or("?");
                let e = item.get("error").and_then(Value::as_str).unwrap_or("error");
                lines.push_str(&format!("[ERROR]  {p} — {e}\n"));
            }
        }
        if let Some(arr) = absent_arr {
            for item in arr.iter().take(80) {
                let p = item.get("path").and_then(Value::as_str).unwrap_or("?");
                lines.push_str(&format!("[absent] {p}\n"));
            }
        }
        body.push_str(&format!(
            "<details>\n<summary>VFS 失败与探测未命中路径 (失败 {f_len} · 未命中 {a_len})</summary>\n\n{}\n\n</details>\n\n",
            fenced_block("text", lines.trim_end())
        ));
    }

    // Collapsible 3: PreviewScene JSON
    if let Some(scene) = sub.report.get("scene").filter(|v| !v.is_null())
        && let Ok(scene_pretty) = serde_json::to_string_pretty(scene)
        && scene_pretty.len() <= 16_000
    {
        body.push_str(&format!(
            "<details>\n<summary>场景装配配方 (PreviewScene JSON)</summary>\n\n{}\n\n</details>\n\n",
            fenced_block("json", &scene_pretty)
        ));
    }

    // Collapsible 4: Compact DiagnosticReport JSON (trimmed if needed to stay within GitHub 65536 char limit)
    let mut report_copy = sub.report.clone();
    // Avoid duplicating full logs array inside raw JSON if already rendered above and size is large
    let mut raw_json = serde_json::to_string_pretty(&report_copy).unwrap_or_default();
    let remaining_budget = MAX_ISSUE_BODY_CHARS.saturating_sub(body.chars().count() + 400);
    if raw_json.chars().count() > remaining_budget {
        if let Some(obj) = report_copy.as_object_mut() {
            if let Some(files) = obj.get_mut("files").and_then(Value::as_object_mut) {
                files.remove("loaded");
            }
            if let Some(renderer) = obj.get_mut("renderer").and_then(Value::as_object_mut) {
                renderer.remove("logs");
            }
        }
        raw_json = serde_json::to_string_pretty(&report_copy).unwrap_or_default();
        if raw_json.chars().count() > remaining_budget {
            raw_json = raw_json
                .chars()
                .take(remaining_budget.saturating_sub(32))
                .collect::<String>()
                + "\n/* ... truncated ... */";
        }
    }
    body.push_str(&format!(
        "<details>\n<summary>完整调试诊断 JSON (DiagnosticReport)</summary>\n\n{}\n\n</details>\n\n",
        fenced_block("json", &raw_json)
    ));

    body.push_str(&format!("<!-- renderer-fingerprint: {fingerprint} -->\n"));

    Ok(FormattedIssue {
        title,
        body,
        category_label: cat_key,
        fingerprint,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sanitizes_mentions_html_and_backtick_fences() {
        let prose = sanitize_prose("Hello <script>alert(1)</script> @admin", 200);
        assert!(!prose.contains("<script>"));
        assert!(!prose.contains("@admin"));
        assert!(prose.contains("@\u{200b}admin"));

        let block = fenced_block("json", "line with ``` triple and ```` quad backticks");
        assert!(block.starts_with("`````json\n"));
        assert!(block.ends_with("\n`````"));
    }

    #[test]
    fn formats_complete_diagnostic_report_into_github_issue() {
        let sub = IssueSubmission {
            category: "vfx".to_string(),
            item_title: "群星手锯".to_string(),
            description: "拉拉菲尔试穿切染色后光效偏色 @someone".to_string(),
            images: vec![],
            report: json!({
                "timestamp": "2026-12-02T13:45:00Z",
                "pageUrl": "https://db.icexiv.top/items/51778.html",
                "error": null,
                "environment": {
                    "summary": "Chrome 134 · Linux",
                    "platform": "Linux",
                    "sdkRev": "7c31e9a4",
                    "canvas": { "pixelWidth": 1280, "pixelHeight": 720, "dpr": 2.0 },
                    "vfs": {
                        "vfsRoot": "36fff7c01c84000011112222",
                        "manifestMeta": { "gameVersion": "2026.11.03.0000.0000" }
                    }
                },
                "itemSpec": { "kind": "weapon", "itemId": 51778, "modelMain": "12885033061" },
                "uiState": { "mode": "actor", "race": "6", "gender": 1, "stainIds": [1, 0], "subIndex": 0 },
                "timingsMs": { "sdkImportMs": 10.5, "sceneLoadMs": 88.2 },
                "scene": { "entities": [{ "id": "item" }] },
                "sceneControls": { "warnings": ["missing optional binder track"] },
                "renderer": {
                    "workerActive": true,
                    "deviceLoss": null,
                    "gpu": {
                        "adapter": { "name": "AMD Radeon RX 7800 XT", "deviceType": "DiscreteGpu", "backend": "Vulkan" },
                        "bcCompression": true,
                        "surfaceFormat": "Bgra8UnormSrgb",
                        "uncapturedErrors": ["Validation Error in shader"],
                        "panics": []
                    },
                    "logs": [
                        { "t": 4.2, "source": "worker", "level": "info", "message": "[icexiv-worker] init WASM: 4.1ms" },
                        { "t": 18.9, "source": "viewport", "level": "info", "message": "[icexiv-viewport] loadScene done" }
                    ]
                },
                "files": {
                    "loadedCount": 12,
                    "absentProbeCount": 1,
                    "totalBytes": 1048576,
                    "absentProbes": [{ "path": "chara/weapon/w0101/obj/body/b0001/b0001.imc" }]
                }
            }),
        };

        let imgs = vec!["https://cdn.icexiv.top/_reports/2026-12/abc.webp".to_string()];
        let issue = format_submission(&sub, &imgs).expect("valid submission");
        assert_eq!(issue.title, "[Renderer/特效] 群星手锯 (#51778 · weapon)");
        assert!(
            issue
                .body
                .contains("![附图 1](https://cdn.icexiv.top/_reports/2026-12/abc.webp)")
        );
        assert!(issue.body.contains("AMD Radeon RX 7800 XT"));
        assert!(issue.body.contains("Validation Error in shader"));
        assert!(issue.body.contains("渲染器时间线日志 (2 条)"));
        assert!(
            issue
                .body
                .contains("chara/weapon/w0101/obj/body/b0001/b0001.imc")
        );
        assert!(!issue.body.contains("@someone"));
        assert!(issue.body.chars().count() < MAX_ISSUE_BODY_CHARS);
    }

    #[test]
    fn rejects_empty_submission_without_error_or_description() {
        let sub = IssueSubmission {
            category: "other".to_string(),
            item_title: "测试".to_string(),
            description: " ".to_string(),
            images: vec![],
            report: json!({ "error": null }),
        };
        assert!(format_submission(&sub, &[]).is_err());
    }
}
