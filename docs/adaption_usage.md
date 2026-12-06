# Adaption AI Usage (from real runs)

Source: `state/brain_calls.jsonl`, written by `TieredBrain` in `engine/diagnose/brain.py` on every diagnosis.

## Summary
- Adaption calls: **22** (22 ok, 0 failed -> fell back)
- Incidents diagnosed by Adaption: **6**
- Tokens: **258,091 in / 11,461 out**
- Est. cost: **$0.05850**  |  Avg latency: **7812.1 ms**
- Share of successful diagnoses by tier: `tier1_adaption` 22, `tier3_playbook` 4

## Adaption calls
| Time (UTC) | Incident | Model | Status | In tok | Out tok | Latency ms | USD | Response id |
|---|---|---|---|---|---|---|---|---|
| 2026-12-06T01:39:35+00:00 | inc_0001 | gemma-4-31b-it | ok | 9343 | 497 | 7495.02 | 0.00217 | `chatcmpl-8bb5e4f3-f145-445f-9f94-93e639c34b6a` |
| 2026-12-06T01:39:45+00:00 | inc_0001 | gemma-4-31b-it | ok | 8737 | 493 | 7305.83 | 0.00204 | `chatcmpl-ea1d1849-7d50-4592-bbc0-410a52168888` |
| 2026-12-06T01:39:53+00:00 | inc_0001 | gemma-4-31b-it | ok | 7904 | 536 | 6136.52 | 0.00190 | `gen-1796521191-O9Pq5MhVzgyc1gI15OKS` |
| 2026-12-06T01:40:04+00:00 | inc_0001 | gemma-4-31b-it | ok | 9813 | 564 | 8020.03 | 0.00230 | `chatcmpl-b0bdc1f1-7bc6-425d-a84b-ac8c6ba0406a` |
| 2026-12-06T01:40:15+00:00 | inc_0001 | gemma-4-31b-it | ok | 8986 | 548 | 7861.4 | 0.00213 | `chatcmpl-32208cc3-73c1-4618-bb12-7681134b790f` |
| 2026-12-06T01:40:25+00:00 | inc_0001 | gemma-4-31b-it | ok | 8943 | 554 | 8023.37 | 0.00212 | `chatcmpl-721d93e9-c70d-45ea-85ce-57d00f18c85c` |
| 2026-12-06T01:40:35+00:00 | inc_0001 | gemma-4-31b-it | ok | 8505 | 554 | 7756.06 | 0.00203 | `chatcmpl-78d5ffe7-e63a-4cfb-b4f5-fd6f2caf9b67` |
| 2026-12-06T01:43:00+00:00 | inc_0001 | gemma-4-31b-it | ok | 9575 | 578 | 9440.07 | 0.00226 | `chatcmpl-cb9a65a4-a99d-4d16-9f81-e1a5869aab6e` |
| 2026-12-06T01:43:11+00:00 | inc_0001 | gemma-4-31b-it | ok | 8309 | 543 | 7916.89 | 0.00199 | `chatcmpl-701bcb10-9fe8-4724-beed-22a39c4575be` |
| 2026-12-06T01:43:22+00:00 | inc_0001 | gemma-4-31b-it | ok | 8937 | 492 | 7326.27 | 0.00208 | `chatcmpl-41f1d9ca-ca96-4810-9b59-2325d87d9bf1` |
| 2026-12-06T01:43:36+00:00 | inc_0001 | gemma-4-31b-it | ok | 9218 | 562 | 8115.22 | 0.00218 | `chatcmpl-d21a143a-0751-4d19-96b1-c554a1274888` |
| 2026-12-06T01:43:50+00:00 | inc_0001 | gemma-4-31b-it | ok | 8957 | 493 | 7589.1 | 0.00209 | `chatcmpl-8dc78205-3436-472e-a4d4-c9663c773c2b` |
| 2026-12-06T01:44:04+00:00 | inc_0001 | gemma-4-31b-it | ok | 9345 | 585 | 8389.99 | 0.00222 | `chatcmpl-1a4bd090-1956-4f72-b1c3-738a48b355af` |
| 2026-12-06T01:44:13+00:00 | inc_0001 | gemma-4-31b-it | ok | 8492 | 512 | 7918.17 | 0.00201 | `chatcmpl-e5f92e32-d22f-40a8-a8a1-7d182d83154e` |
| 2026-12-06T01:46:45+00:00 | inc_0005 | gemma-4-31b-it | ok | 15628 | 474 | 7914.74 | 0.00341 | `chatcmpl-4c487d5d-8b73-4ee0-82c3-600792479045` |
| 2026-12-06T01:48:57+00:00 | inc_0006 | gemma-4-31b-it | ok | 13804 | 504 | 7733.33 | 0.00306 | `chatcmpl-b0e6f083-e0f4-49a7-a4f8-8ce2df24a5d7` |
| 2026-12-06T01:50:42+00:00 | inc_0007 | gemma-4-31b-it | ok | 16217 | 520 | 8441.41 | 0.00356 | `chatcmpl-e6a99136-1424-49f2-859d-6b80ba154919` |
| 2026-12-06T01:50:50+00:00 | inc_0007 | gemma-4-31b-it | ok | 16257 | 493 | 8487.87 | 0.00355 | `chatcmpl-1e0382dc-1cc9-468e-9fdc-46c343a1688a` |
| 2026-12-06T01:51:01+00:00 | inc_0008 | gemma-4-31b-it | ok | 17769 | 482 | 8378.66 | 0.00384 | `chatcmpl-0f0bff44-a6b3-419f-ad2f-57a73e4a0bd1` |
| 2026-12-06T01:51:06+00:00 | inc_0008 | gemma-4-31b-it | ok | 17808 | 466 | 5010.74 | 0.00384 | `gen-1796521865-pmBHKbDMIQhIZ5IBUmGs` |
| 2026-12-06T01:51:16+00:00 | inc_0009 | gemma-4-31b-it | ok | 17752 | 444 | 7541.71 | 0.00382 | `chatcmpl-ae4a4f0e-908f-4880-9c55-bde5f6d8d907` |
| 2026-12-06T01:51:25+00:00 | inc_0009 | gemma-4-31b-it | ok | 17792 | 567 | 9063.08 | 0.00390 | `chatcmpl-d8e909b7-4298-4965-b5b8-6d411710b54e` |
