from reviewer.diff import annotate_patch, commentable_lines, parse_unified_diff, render_pull_files

PATCH = """@@ -10,4 +10,5 @@ function x() {
 const a = 1;
-const b = 2;
+const b = 3;
+const c = 4;
 return a;
\\ No newline at end of file"""


def test_annotate_patch_numbers_new_side_lines():
    lines = annotate_patch(PATCH).splitlines()
    assert lines[0].startswith("@@")
    assert lines[1] == "  10   const a = 1;"
    assert lines[2] == "     - const b = 2;"
    assert lines[3] == "  11 + const b = 3;"
    assert lines[4] == "  12 + const c = 4;"
    assert lines[5] == "  13   return a;"
    assert len(lines) == 6  # "\ No newline" dropped


def test_commentable_lines_are_context_and_added_lines():
    assert commentable_lines(PATCH) == {10, 11, 12, 13}
    assert commentable_lines(None) == set()


def test_parse_unified_diff_handles_added_modified_removed():
    diff = """diff --git a/new.ts b/new.ts
--- /dev/null
+++ b/new.ts
@@ -0,0 +1,2 @@
+a
+b
diff --git a/old.ts b/old.ts
--- a/old.ts
+++ /dev/null
@@ -1,1 +0,0 @@
-gone
diff --git a/mod.ts b/mod.ts
--- a/mod.ts
+++ b/mod.ts
@@ -1,2 +1,2 @@
-x
+y
 z
"""
    files = {f.filename: f for f in parse_unified_diff(diff)}
    assert files["new.ts"].status == "added" and files["new.ts"].additions == 2
    assert files["old.ts"].status == "removed" and files["old.ts"].deletions == 1
    assert files["mod.ts"].status == "modified"
    assert files["mod.ts"].patch.startswith("@@ -1,2 +1,2 @@")


def test_render_truncates_and_names_what_was_left_out(mini_repo):
    files = mini_repo.pull_files * 3
    rendered = render_pull_files(files, max_chars=200)
    assert "Diff truncated" in rendered
    assert "read_file" in rendered


def test_search_ands_terms_and_shows_lines(mini_repo):
    result = mini_repo.search("useState enrichmentError")
    assert result.startswith("src/useEnrichment.ts")
    assert "2: const [enrichmentError" in result
    assert "node_modules" not in result


def test_search_falls_back_to_best_partial_match(mini_repo):
    result = mini_repo.search("enrichmentError doesNotExistAnywhere")
    assert "No file contains all 2 terms" in result
    assert "src/useEnrichment.ts" in result


def test_search_paths_only_mimics_github_search(mini_repo):
    assert mini_repo.search_paths_only("enrichmentError") == "- src/useEnrichment.ts"
    assert mini_repo.search("zzz") == "No matches found."


def test_read_file_numbers_lines_and_guards_paths(mini_repo):
    result = mini_repo.read_file("src/Search.tsx", 2, 3)
    assert result.splitlines()[0] == "src/Search.tsx lines 2-3 of 6"
    assert "   2    <section>" in result
    assert "more line(s)" in result
    assert mini_repo.read_file("../../etc/passwd").startswith("Refused")
    assert mini_repo.read_file("src/missing.ts").startswith("File not found")
