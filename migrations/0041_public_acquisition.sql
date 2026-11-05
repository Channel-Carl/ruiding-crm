-- Public research only. Never writes organization_unit or sales_opportunity.
CREATE TABLE acquisition_run (
 id INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT NOT NULL UNIQUE,
 origin TEXT NOT NULL CHECK(origin IN ('manual','scheduled')), retry_of INTEGER REFERENCES acquisition_run(id),
 method_version TEXT NOT NULL, model TEXT NOT NULL, groups_json TEXT NOT NULL CHECK(json_valid(groups_json)),
 status TEXT NOT NULL CHECK(status IN ('queued','running','success','partial','failed')),
 started_at TEXT NOT NULL, finished_at TEXT, error TEXT, summary TEXT,
 real_validated INTEGER NOT NULL DEFAULT 0 CHECK(real_validated IN (0,1)),
 active INTEGER UNIQUE CHECK(active=1 OR active IS NULL)
);
CREATE TABLE acquisition_trace (
 id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL REFERENCES acquisition_run(id),
 group_name TEXT NOT NULL, phase TEXT NOT NULL, direction TEXT NOT NULL, tool TEXT NOT NULL,
 input_json TEXT NOT NULL CHECK(json_valid(input_json)), output_json TEXT NOT NULL CHECK(json_valid(output_json)),
 status TEXT NOT NULL CHECK(status IN ('success','failed')), created_at TEXT NOT NULL
);
CREATE INDEX acquisition_trace_run ON acquisition_trace(run_id,id);
CREATE TABLE acquisition_candidate (
 id INTEGER PRIMARY KEY AUTOINCREMENT, identity_key TEXT NOT NULL UNIQUE, project_key TEXT NOT NULL,
 payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), row_version INTEGER NOT NULL DEFAULT 1 CHECK(row_version>=1),
 first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, last_change TEXT NOT NULL
);
CREATE INDEX acquisition_candidate_project ON acquisition_candidate(project_key);
CREATE TABLE acquisition_observation (
 id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL REFERENCES acquisition_run(id),
 candidate_id INTEGER NOT NULL REFERENCES acquisition_candidate(id), group_name TEXT NOT NULL,
 change_kind TEXT NOT NULL CHECK(change_kind IN ('new','changed','evidence','unchanged','unverified','not_checked')),
 payload_json TEXT NOT NULL CHECK(json_valid(payload_json)), created_at TEXT NOT NULL,
 UNIQUE(run_id,candidate_id,group_name)
);
CREATE TABLE acquisition_group (
 name TEXT PRIMARY KEY, last_assigned TEXT, last_complete TEXT
);
CREATE TABLE acquisition_source (
 url TEXT PRIMARY KEY, required INTEGER NOT NULL DEFAULT 0 CHECK(required IN (0,1)),
 reason TEXT NOT NULL, last_success TEXT, last_failure TEXT
);
INSERT INTO acquisition_source(url,required,reason) VALUES
 ('https://www.ccgp.gov.cn/',1,'全国采购公告与意向，保底入口；还需追查采购人原文及地方平台'),
 ('https://www.ggzy.gov.cn/',1,'全国公共资源交易入口；名单外来源仍须自主搜索');
