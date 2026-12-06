# SIDER 4.1 (bundled source data)

Unmodified copies of the three SIDER 4.1 release files (21 Oct 2015). This folder is the single
source of truth for `scripts/build_knowledge_db.py`, so building needs no network access to SIDER.
Only these files are tracked here; everything else in `backend/data/` is generated and git-ignored.

| File | Size | Rows × cols | MD5 |
|---|---|---|---|
| drug_names.tsv | 34,759 B | 1,430 × 2 | `ffec201670bf8599a7a22b2dd811fc89` |
| meddra_all_se.tsv.gz | 2,381,171 B | 309,849 × 6 | `e05270a185a67b059466e26549da425e` |
| meddra_freq.tsv.gz | 2,058,445 B | 291,632 × 10 | `f96490165d34b8182c3fcffe72c56351` |

`meddra_all_se` covers 1,430 drugs and 4,251 distinct MedDRA Preferred Terms.

The build checks every file's size and MD5 before use. If a file here is missing or fails the check,
it tries `backend/sider/` (older layout), then the official server
`http://sideeffects.embl.de/media/download/`, then an Internet Archive snapshot of it. If no source
gives the exact bytes, it stops with an error and leaves `knowledge.db` untouched.

**Provenance:** originally published at `http://sideeffects.embl.de/media/download/`. That host was
refusing connections in Dec 2026; these copies match the Internet Archive snapshots of those URLs
byte for byte.

**Citation:** Kuhn M, Letunic I, Jensen LJ, Bork P. *The SIDER database of drugs and side
effects.* Nucleic Acids Research 44(D1):D1075–D1079 (2016). doi:10.1093/nar/gkv1075

**Licence:** SIDER is distributed by EMBL under Creative Commons
Attribution-NonCommercial-ShareAlike 4.0 (CC BY-NC-SA 4.0). Non-commercial use with attribution
only; derivatives must be shared under the same licence.
