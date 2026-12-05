use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    path::Path,
    process::{Command, Output},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    thread,
    time::Duration,
};

use md5::{Digest, Md5};

#[derive(Clone, Debug)]
struct Request {
    method: String,
    target: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

struct Server {
    endpoint: String,
    requests: Arc<Mutex<Vec<Request>>>,
    stop: Arc<AtomicBool>,
    thread: Option<thread::JoinHandle<()>>,
}

impl Server {
    fn start(handler: impl Fn(&Request) -> (u16, String) + Send + Sync + 'static) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        listener.set_nonblocking(true).unwrap();
        let requests = Arc::new(Mutex::new(Vec::new()));
        let stop = Arc::new(AtomicBool::new(false));
        let worker_requests = requests.clone();
        let worker_stop = stop.clone();
        let handler = Arc::new(handler);
        let worker = thread::spawn(move || {
            let mut workers = Vec::new();
            while !worker_stop.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let requests = worker_requests.clone();
                        let handler = handler.clone();
                        workers.push(thread::spawn(move || {
                            let request = read_request(&mut stream);
                            requests.lock().unwrap().push(request.clone());
                            let (status, body) = handler(&request);
                            let response = format!("HTTP/1.1 {status} Mock\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                            let _ = stream.write_all(response.as_bytes());
                        }));
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(2))
                    }
                    Err(error) => panic!("accept: {error}"),
                }
            }
            for worker in workers {
                worker.join().unwrap();
            }
        });
        Self {
            endpoint,
            requests,
            stop,
            thread: Some(worker),
        }
    }

    fn command(&self, cwd: &Path) -> Command {
        let mut cmd = command(cwd);
        // The S3 endpoint already starts with the test bucket's "127." prefix.
        cmd.env("TOS_BUCKET", "127")
            .env("TOS_REGION", "cn-beijing")
            .env("TOS_ACCESS_KEY", "test-access")
            .env("TOS_SECRET_KEY", "test-secret")
            .env("TOS_ENDPOINT", &self.endpoint);
        cmd
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        self.thread.take().unwrap().join().unwrap();
    }
}

fn read_request(stream: &mut TcpStream) -> Request {
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    let mut data = Vec::new();
    let header_end = loop {
        let mut buf = [0; 8192];
        let count = stream.read(&mut buf).unwrap();
        assert!(count > 0, "Incomplete request");
        data.extend_from_slice(&buf[..count]);
        if let Some(end) = data.windows(4).position(|w| w == b"\r\n\r\n") {
            break end + 4;
        }
    };
    let head = String::from_utf8(data[..header_end].to_vec()).unwrap();
    let mut lines = head.lines();
    let mut first = lines.next().unwrap().split_whitespace();
    let method = first.next().unwrap().to_owned();
    let target = first.next().unwrap().to_owned();
    let headers: HashMap<_, _> = lines
        .filter_map(|line| line.split_once(':'))
        .map(|(k, v)| (k.to_ascii_lowercase(), v.trim().to_owned()))
        .collect();
    let len = headers
        .get("content-length")
        .map_or(0, |v| v.parse::<usize>().unwrap());
    while data.len() < header_end + len {
        let mut buf = [0; 8192];
        let count = stream.read(&mut buf).unwrap();
        assert!(count > 0, "Incomplete body");
        data.extend_from_slice(&buf[..count]);
    }
    Request {
        method,
        target,
        headers,
        body: data[header_end..header_end + len].to_vec(),
    }
}

fn command(cwd: &Path) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_sync-tos"));
    cmd.current_dir(cwd).env_clear().arg("--no-progress");
    cmd
}

fn success(output: Output) -> String {
    let logs = String::from_utf8(output.stderr).unwrap();
    assert!(output.status.success(), "{logs}");
    logs
}

fn write(root: &Path, key: &str, bytes: &[u8]) {
    let path = root.join("cdn/assets").join(key);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

fn index_key(c: char) -> String {
    format!("index/{c}{c}/{}.json", c.to_string().repeat(64))
}

#[test]
fn sync_paginates_retries_skips_and_publishes_tree_bottom_up() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    write(root, "blobs/00/existing", b"not read or uploaded");
    write(root, "blobs/11/new", b"new binary payload");
    write(root, &index_key('a'), br#"{"kind":"leaf","entries":{}}"#);
    write(
        root,
        &index_key('b'),
        serde_json::json!({"kind":"node","children":["a".repeat(64)]})
            .to_string()
            .as_bytes(),
    );
    write(
        root,
        &index_key('c'),
        serde_json::json!({"kind":"node","children":["b".repeat(64)]})
            .to_string()
            .as_bytes(),
    );
    write(root, "icons/same.webp", b"same");
    write(root, "icons/changed.webp", b"changed");
    write(root, "portraits/中文 +%.webp", b"portrait");
    write(root, "orchestrion/1.mp3", b"raw mp3 bytes");
    let attempts = Arc::new(AtomicUsize::new(0));
    let retry_attempts = attempts.clone();
    let server = Server::start(move |r| {
        if r.method == "GET" {
            let url = reqwest::Url::parse(&format!("http://example.com{}", r.target)).unwrap();
            let query: HashMap<_, _> = url.query_pairs().into_owned().collect();
            assert_eq!(query["list-type"], "2");
            let contents = match query["prefix"].as_str() {
                "release/blobs/" if !query.contains_key("continuation-token") => return (200,
                    "<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>a+/=</NextContinuationToken><Contents><Key>release/blobs/00/existing</Key><ETag>&quot;ignore&quot;</ETag><Size>1</Size></Contents></ListBucketResult>".into()),
                "release/blobs/" => { assert_eq!(query["continuation-token"], "a+/="); String::new() }
                "release/icons/" => format!("<Contents><Key>release/icons/same.webp</Key><ETag>&quot;{}&quot;</ETag><Size>4</Size></Contents>", hex::encode(Md5::digest(b"same"))),
                _ => String::new(),
            };
            return (
                200,
                format!(
                    "<ListBucketResult xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\"><IsTruncated>false</IsTruncated>{contents}</ListBucketResult>"
                ),
            );
        }
        if r.target == "/release/blobs/11/new" && retry_attempts.fetch_add(1, Ordering::SeqCst) == 0
        {
            (503, "try again".into())
        } else {
            (200, String::new())
        }
    });
    let logs = success(
        server
            .command(root)
            .env("TOS_PREFIX", "/release/")
            .args(["--jobs", "2"])
            .output()
            .unwrap(),
    );
    assert!(
        logs.contains("uploaded=7") && logs.contains("skipped=2"),
        "{logs}"
    );
    assert!(logs.contains("Retrying S3 request"));
    let requests = server.requests.lock().unwrap();
    let puts: Vec<_> = requests.iter().filter(|r| r.method == "PUT").collect();
    assert_eq!(puts.len(), 8); // Seven unique uploads, plus one retry.
    assert_eq!(puts[0].body, puts[1].body);
    assert!(
        puts.iter()
            .all(|r| !r.target.contains("existing") && !r.target.contains("same.webp"))
    );
    let targets: Vec<_> = puts.iter().map(|r| r.target.as_str()).collect();
    assert_eq!(
        &targets[..5],
        [
            "/release/blobs/11/new",
            "/release/blobs/11/new",
            &format!("/release/{}", index_key('a')),
            &format!("/release/{}", index_key('b')),
            &format!("/release/{}", index_key('c'))
        ]
    );
    for r in puts {
        assert!(r.headers["authorization"].starts_with("AWS4-HMAC-SHA256 Credential=test-access/"));
        assert_eq!(
            r.headers["x-amz-content-sha256"],
            hex::encode(sha2::Sha256::digest(&r.body))
        );
        if r.target.contains("/blobs/") || r.target.contains("/index/") {
            assert_eq!(r.headers["content-encoding"], "gzip");
            assert_eq!(
                r.headers["cache-control"],
                "public, max-age=31536000, immutable"
            );
        } else {
            assert!(!r.headers.contains_key("content-encoding"));
            assert_eq!(r.headers["cache-control"], "public, max-age=604800");
        }
        if r.target.ends_with(".mp3") {
            assert_eq!(r.body, b"raw mp3 bytes");
            assert_eq!(r.headers["content-type"], "audio/mpeg");
        }
    }
    assert!(targets.contains(&"/release/portraits/%E4%B8%AD%E6%96%87%20%2B%25.webp"));
}

#[test]
fn dry_runs_never_mutate_including_raw_put_and_delete() {
    let tmp = tempfile::tempdir().unwrap();
    write(tmp.path(), "blobs/ab/payload", b"payload");
    fs::write(tmp.path().join("file.bin"), b"raw upload").unwrap();
    let server = Server::start(|r| {
        assert_eq!(r.method, "GET", "dry-run mutated the remote");
        (
            200,
            "<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>".into(),
        )
    });
    for flags in [
        vec![],
        vec!["--put", "file.bin", "_deploy/site.tar"],
        vec!["--delete", "_deploy/site.tar"],
    ] {
        success(
            server
                .command(tmp.path())
                .arg("--dry-run")
                .args(&flags)
                .output()
                .unwrap(),
        );
        success(
            command(tmp.path())
                .arg("--offline-dry-run")
                .args(&flags)
                .output()
                .unwrap(),
        );
    }
    assert_eq!(server.requests.lock().unwrap().len(), 1);
}

#[test]
fn fatal_blob_failure_prevents_index_publication() {
    let tmp = tempfile::tempdir().unwrap();
    write(tmp.path(), "blobs/ab/payload", b"payload");
    write(
        tmp.path(),
        &index_key('a'),
        br#"{"kind":"leaf","entries":{}}"#,
    );
    let server = Server::start(|r| {
        if r.method == "GET" {
            (200, "<ListBucketResult/>".into())
        } else {
            (403, "access denied".into())
        }
    });
    let result = server.command(tmp.path()).output().unwrap();
    assert!(!result.status.success());
    let requests = server.requests.lock().unwrap();
    let puts: Vec<_> = requests.iter().filter(|r| r.method == "PUT").collect();
    assert_eq!(puts.len(), 1); // 403 is terminal; no retry and no index upload.
    assert_eq!(puts[0].target, "/assets/blobs/ab/payload");
}

#[test]
fn only_forces_upload_and_concurrency_is_bounded() {
    let tmp = tempfile::tempdir().unwrap();
    for i in 0..8 {
        write(tmp.path(), &format!("blobs/ab/{i}"), b"payload");
    }
    let active = Arc::new(AtomicUsize::new(0));
    let max = Arc::new(AtomicUsize::new(0));
    let worker_active = active.clone();
    let worker_max = max.clone();
    let server = Server::start(move |r| {
        assert_eq!(r.method, "PUT"); // --only does not perform a remote listing.
        let count = worker_active.fetch_add(1, Ordering::SeqCst) + 1;
        worker_max.fetch_max(count, Ordering::SeqCst);
        thread::sleep(Duration::from_millis(40));
        worker_active.fetch_sub(1, Ordering::SeqCst);
        (200, String::new())
    });
    let keys: Vec<_> = (0..8).map(|i| format!("blobs/ab/{i}")).collect();
    success(
        server
            .command(tmp.path())
            .args(["--jobs", "2", "--only"])
            .args(&keys)
            .output()
            .unwrap(),
    );
    assert_eq!(max.load(Ordering::SeqCst), 2);
    assert_eq!(server.requests.lock().unwrap().len(), 8);
}

#[test]
fn raw_put_and_delete_use_exact_keys_without_prefix() {
    let tmp = tempfile::tempdir().unwrap();
    fs::write(tmp.path().join("site.bin"), b"site archive").unwrap();
    let server = Server::start(|_| (200, String::new()));
    success(
        server
            .command(tmp.path())
            .env("TOS_PREFIX", "assets")
            .args(["--put", "site.bin", "_deploy/site.bin"])
            .output()
            .unwrap(),
    );
    success(
        server
            .command(tmp.path())
            .env("TOS_PREFIX", "assets")
            .args(["--delete", "_deploy/site.bin"])
            .output()
            .unwrap(),
    );
    let requests = server.requests.lock().unwrap();
    assert_eq!(requests.len(), 2);
    assert_eq!(requests[0].target, "/_deploy/site.bin");
    assert_eq!(requests[0].body, b"site archive");
    assert_eq!(requests[0].headers["cache-control"], "no-store");
    assert!(!requests[0].headers.contains_key("content-encoding"));
    assert_eq!(requests[1].method, "DELETE");
    assert_eq!(requests[1].target, "/_deploy/site.bin");
}
