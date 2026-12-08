use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};

use chrono::{DateTime, Duration, TimeZone, Utc};
use learn_anything::cli::execute;
use learn_anything::cli::shared::PageFetcher;
use learn_anything::page::{FetchedPage, PageBody};
use learn_anything::store::SqliteStore;

struct MockFetcher {
    pages: HashMap<String, Result<FetchedPage, String>>,
    calls: AtomicUsize,
}

impl MockFetcher {
    fn new() -> Self {
        Self {
            pages: HashMap::new(),
            calls: AtomicUsize::new(0),
        }
    }

    fn with_html(mut self, url: &str, body: &str) -> Self {
        self.pages.insert(
            url.to_string(),
            Ok(FetchedPage {
                status: 200,
                content_type: "text/html".to_string(),
                body: PageBody::Text(body.to_string()),
            }),
        );
        self
    }

    fn call_count(&self) -> usize {
        self.calls.load(Ordering::SeqCst)
    }
}

impl PageFetcher for MockFetcher {
    fn fetch(&self, url: &str) -> Result<FetchedPage, String> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        self.pages
            .get(url)
            .cloned()
            .unwrap_or_else(|| Err(format!("not mocked: {url}")))
    }
}

fn now() -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 3, 1, 12, 0, 0).unwrap()
}

fn run(
    store: &SqliteStore,
    fetcher: &dyn PageFetcher,
    args: &[&str],
    at: DateTime<Utc>,
    stdin: Option<&str>,
) -> String {
    let mut argv = vec!["learn"];
    argv.extend_from_slice(args);
    execute(store, &argv, at, fetcher, stdin)
        .unwrap_or_else(|e| panic!("command {:?} failed: {e}", args))
        .output
        .text
}

fn run_json(
    store: &SqliteStore,
    fetcher: &dyn PageFetcher,
    args: &[&str],
    at: DateTime<Utc>,
    stdin: Option<&str>,
) -> serde_json::Value {
    let mut argv = vec!["learn", "--json"];
    argv.extend_from_slice(args);
    let exec = execute(store, &argv, at, fetcher, stdin)
        .unwrap_or_else(|e| panic!("command {:?} failed: {e}", args));
    assert!(exec.json);
    exec.output.json
}

fn run_err(
    store: &SqliteStore,
    fetcher: &dyn PageFetcher,
    args: &[&str],
    at: DateTime<Utc>,
    stdin: Option<&str>,
) -> String {
    let mut argv = vec!["learn"];
    argv.extend_from_slice(args);
    execute(store, &argv, at, fetcher, stdin)
        .err()
        .unwrap_or_else(|| panic!("expected command {:?} to fail", args))
        .to_string()
}

const SAMPLE_HTML: &str = "<html><body><h1>Syllabus</h1><p>Before studying linear algebra, students must master vector arithmetic and matrix multiplication in detail.</p></body></html>";

#[test]
fn status_empty_and_full_goal_topic_edge_source_flow() {
    let store = SqliteStore::open_in_memory().unwrap();
    let fetcher = MockFetcher::new().with_html("https://ocw.org/la", SAMPLE_HTML);

    assert_eq!(
        run(&store, &fetcher, &["status"], now(), None),
        "no goals yet (create one with: learn goal add)"
    );

    let t1 = run_json(
        &store,
        &fetcher,
        &[
            "topic",
            "add",
            "--title",
            "Vector Arithmetic",
            "--can-do",
            "Given two vectors, add and scale them.",
            "--subject",
            "math",
            "--stage",
            "Add 2D vectors",
            "--stage",
            "Scale vectors",
        ],
        now(),
        None,
    )["id"]
        .as_str()
        .unwrap()
        .to_string();

    let t2 = run_json(
        &store,
        &fetcher,
        &[
            "topic",
            "add",
            "--title",
            "Linear Algebra",
            "--can-do",
            "Given a linear system, solve it with Gaussian elimination.",
            "--subject",
            "math",
            "--stage",
            "Row reduce 2x2",
            "--stage",
            "Row reduce nxn",
        ],
        now(),
        None,
    )["id"]
        .as_str()
        .unwrap()
        .to_string();

    let src_id = run_json(
        &store,
        &fetcher,
        &[
            "source",
            "add",
            "--title",
            "MIT OCW LA",
            "--url",
            "https://ocw.org/la",
            "--tier",
            "A",
            "--outline",
            "Unit 1: Vectors",
        ],
        now(),
        None,
    )["id"]
        .as_str()
        .unwrap()
        .to_string();

    let edge_out = run(
        &store,
        &fetcher,
        &[
            "edge",
            "add",
            &t2,
            &t1,
            "--source",
            &src_id,
            "--locator",
            "Syllabus",
            "--quote",
            "students must master vector arithmetic and matrix multiplication",
        ],
        now(),
        None,
    );
    assert!(edge_out.contains("edge topic=linear-algebra prereq=vector-arithmetic"));

    let g_out = run_json(
        &store,
        &fetcher,
        &[
            "goal",
            "add",
            "--target",
            &t2,
            "--text",
            "Solve linear systems",
            "--why",
            "ML",
            "--depth",
            "use",
        ],
        now(),
        None,
    );
    let gid = g_out["id"].as_str().unwrap().to_string();
    assert_eq!(g_out["bloom"], "apply-analyze");

    // Status sees goal as grounded (no `ungrounded` line) and caches quote_verified.
    let st = run(&store, &fetcher, &["status"], now(), None);
    assert!(!st.contains("ungrounded="));
    assert!(st.contains("next goal=solve-linear-systems topic=vector-arithmetic"));

    // Verify quote_verified was cached in SQLite!
    assert_eq!(
        store
            .list_edge_quote_verified()
            .unwrap()
            .get(&(t2.clone(), t1.clone())),
        Some(&true)
    );

    // Next & evidence & roadmap & due
    let next_out = run(&store, &fetcher, &["next", &gid], now(), None);
    assert!(next_out.contains("next topic=vector-arithmetic"));

    let ev1 = run(
        &store,
        &fetcher,
        &[
            "evidence",
            "add",
            &t1,
            "--score",
            "full",
            "--kind",
            "stage",
            "--source",
            "lesson",
            "--goal",
            &gid,
        ],
        now(),
        None,
    );
    assert!(ev1.contains("stage=2/2"));

    run(
        &store,
        &fetcher,
        &[
            "evidence",
            "add",
            &t1,
            "--score",
            "full",
            "--kind",
            "stage",
            "--source",
            "lesson",
        ],
        now(),
        None,
    );
    // Transfer on next UTC day masters t1
    let tomorrow = now() + Duration::days(1);
    let ev_tr = run(
        &store,
        &fetcher,
        &[
            "evidence",
            "add",
            &t1,
            "--score",
            "full",
            "--kind",
            "transfer",
            "--source",
            "lesson",
        ],
        tomorrow,
        None,
    );
    assert!(ev_tr.contains("mastered=yes"));

    let rm = run(
        &store,
        &fetcher,
        &["roadmap", &gid, "--save", "--reason", "initial"],
        tomorrow,
        None,
    );
    assert!(rm.contains("saved version=1 reason=initial"));

    // Delete goal
    let del = run(&store, &fetcher, &["goal", "delete", &gid], tomorrow, None);
    assert_eq!(del, "deleted id=solve-linear-systems");
    assert_eq!(
        run(&store, &fetcher, &["goal", "list"], tomorrow, None),
        "no goals yet"
    );
}

#[test]
fn source_read_save_and_map_apply_avoid_duplicate_fetch_and_apply_atomically() {
    let store = SqliteStore::open_in_memory().unwrap();
    let fetcher = MockFetcher::new().with_html("https://ocw.org/la", SAMPLE_HTML);

    // 1. `source read <url> --save` fetches once and saves page_text
    let read_json = run_json(
        &store,
        &fetcher,
        &["source", "read", "https://ocw.org/la", "--save"],
        now(),
        None,
    );
    assert_eq!(read_json["saved"], true);
    assert_eq!(fetcher.call_count(), 1);

    // 2. `map apply` with the same URL reuses saved page_text (0 extra HTTP fetches!)
    let payload = serde_json::json!({
        "sources": [{
            "id": "ocw",
            "title": "MIT OCW",
            "url": "https://ocw.org/la",
            "tier": "A",
            "outline": "Unit 1"
        }],
        "topics": [
            {
                "id": "vec",
                "title": "Vectors",
                "canDo": "Add vectors",
                "subject": "math",
                "stages": ["s1", "s2"]
            },
            {
                "id": "mat",
                "title": "Matrices",
                "canDo": "Multiply matrices",
                "subject": "math",
                "stages": ["s1", "s2"]
            }
        ],
        "links": [
            { "topicId": "mat", "sourceId": "ocw", "role": "teaches", "locator": "Ch 1" }
        ],
        "edges": [
            {
                "topicId": "mat",
                "prereqId": "vec",
                "sourceId": "ocw",
                "locator": "Syllabus",
                "quote": "students must master vector arithmetic and matrix multiplication",
                "encompass": 0.5
            }
        ],
        "goal": {
            "targetId": "mat",
            "text": "Master matrices",
            "why": "graphics",
            "depth": "use"
        },
        "mastery": [
            { "topicId": "vec", "state": "inferred-known" }
        ],
        "evidence": [
            { "topicId": "vec", "score": "full", "note": "pre-map check" }
        ],
        "roadmapReason": "initial map"
    })
    .to_string();

    let applied = run_json(
        &store,
        &fetcher,
        &["map", "apply"],
        now(),
        Some(&payload),
    );
    assert_eq!(fetcher.call_count(), 1, "map apply must reuse saved page_text");
    assert_eq!(applied["topics"].as_array().unwrap().len(), 2);
    assert_eq!(applied["edges"], 1);
    assert_eq!(applied["roadmapVersion"], 1);
    assert_eq!(applied["goal"]["id"], "master-matrices");

    // 3. `reset --confirm` wipes all tables while keeping schema intact
    let err = run_err(&store, &fetcher, &["reset"], now(), None);
    assert!(err.contains("--confirm"));
    let res = run_json(&store, &fetcher, &["reset", "--confirm"], now(), None);
    assert_eq!(res["reset"], true);
    assert_eq!(
        run(&store, &fetcher, &["status"], now(), None),
        "no goals yet (create one with: learn goal add)"
    );
}

#[test]
fn topic_find_split_merge_and_profile_export_import_roundtrip() {
    let store = SqliteStore::open_in_memory().unwrap();
    let fetcher = MockFetcher::new();

    run(
        &store,
        &fetcher,
        &[
            "topic",
            "add",
            "--title",
            "Calculus Limits",
            "--can-do",
            "Evaluate limits",
            "--subject",
            "math",
            "--stage",
            "One-sided",
            "--stage",
            "Two-sided",
            "--stage",
            "Epsilon-delta",
        ],
        now(),
        None,
    );

    let found = run(&store, &fetcher, &["topic", "find", "limits"], now(), None);
    assert!(found.contains("topic id=calculus-limits"));

    let split_out = run_json(
        &store,
        &fetcher,
        &[
            "topic",
            "split",
            "calculus-limits",
            "--stage",
            "1",
            "--title",
            "One-Sided Limits",
            "--can-do",
            "Evaluate one-sided limits",
            "--stage-text",
            "Left limit",
            "--stage-text",
            "Right limit",
        ],
        now(),
        None,
    );
    assert_eq!(split_out["id"], "one-sided-limits");
    assert_eq!(split_out["original"]["stages"].as_array().unwrap().len(), 2);

    run(
        &store,
        &fetcher,
        &["profile", "set", "--language", "zh"],
        now(),
        None,
    );
    assert_eq!(
        run(&store, &fetcher, &["profile", "show"], now(), None),
        "language=zh"
    );

    let tmp = std::env::temp_dir().join(format!("learn-export-{}.json", std::process::id()));
    let tmp_str = tmp.to_str().unwrap().to_string();
    run(&store, &fetcher, &["export", "--out", &tmp_str], now(), None);

    let store2 = SqliteStore::open_in_memory().unwrap();
    let imp = run_json(&store2, &fetcher, &["import", &tmp_str], now(), None);
    assert_eq!(imp["topics"], 2);
    assert_eq!(imp["edges"], 1);
    assert_eq!(
        run(&store2, &fetcher, &["profile", "show"], now(), None),
        "language=zh"
    );
    let _ = std::fs::remove_file(&tmp);
}

#[test]
fn topic_merge_show_due_edge_remove_and_check_removed() {
    let store = SqliteStore::open_in_memory().unwrap();
    let fetcher = MockFetcher::new().with_html("https://ocw.org/la", SAMPLE_HTML);

    // `check` command is removed per D4
    let check_err = run_err(&store, &fetcher, &["check", "start", "g1"], now(), None);
    assert!(!check_err.is_empty());

    for (title, can_do) in [
        ("Topic A", "Do A"),
        ("Topic B", "Do B"),
        ("Topic C", "Do C"),
    ] {
        run(
            &store,
            &fetcher,
            &[
                "topic", "add", "--title", title, "--can-do", can_do, "--subject", "math",
                "--stage", "s1", "--stage", "s2",
            ],
            now(),
            None,
        );
    }

    run(&store, &fetcher, &["edge", "add", "topic-b", "topic-a"], now(), None);
    run(&store, &fetcher, &["edge", "add", "topic-c", "topic-b"], now(), None);

    let merge_out = run_json(&store, &fetcher, &["topic", "merge", "topic-a", "topic-b"], now(), None);
    assert_eq!(merge_out["drop"], "topic-b");
    assert_eq!(merge_out["into"], "topic-a");

    let show_c = run(&store, &fetcher, &["topic", "show", "topic-c"], now(), None);
    assert!(show_c.contains("prereq id=topic-a"));

    let rem = run(&store, &fetcher, &["edge", "remove", "topic-c", "topic-a"], now(), None);
    assert_eq!(rem, "removed topic=topic-c prereq=topic-a");

    let due_out = run(&store, &fetcher, &["due"], now(), None);
    assert_eq!(due_out, "due=0");
}

#[test]
fn map_apply_rolls_back_on_error_and_supports_file() {
    let store = SqliteStore::open_in_memory().unwrap();
    let fetcher = MockFetcher::new().with_html("https://ocw.org/la", SAMPLE_HTML);

    let bad_payload = serde_json::json!({
        "sources": [{
            "id": "ocw",
            "title": "MIT OCW",
            "url": "https://ocw.org/la",
            "tier": "A",
            "outline": "Unit 1"
        }],
        "topics": [
            { "id": "a", "title": "A", "canDo": "A", "subject": "m", "stages": ["s1", "s2"] },
            { "id": "b", "title": "B", "canDo": "B", "subject": "m", "stages": ["s1", "s2"] }
        ],
        "edges": [
            {
                "topicId": "b",
                "prereqId": "a",
                "sourceId": "ocw",
                "locator": "Ch 1",
                "quote": "this quote is definitely not in the page text at all"
            }
        ]
    })
    .to_string();

    let tmp = std::env::temp_dir().join(format!("learn-map-bad-{}.json", std::process::id()));
    std::fs::write(&tmp, &bad_payload).unwrap();
    let err = run_err(
        &store,
        &fetcher,
        &["map", "apply", "--file", tmp.to_str().unwrap()],
        now(),
        None,
    );
    let _ = std::fs::remove_file(&tmp);
    assert!(err.contains("--quote is not in the saved text"));
    // Transaction rolled back: no topics or sources persisted
    assert!(store.list_all_topics().unwrap().is_empty());
    assert!(store.list_sources().unwrap().is_empty());
}
