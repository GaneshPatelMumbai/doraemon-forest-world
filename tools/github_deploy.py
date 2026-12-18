#!/usr/bin/env python3
"""
One-command GitHub publisher & GitHub Pages deployer for GaneshPatelMumbai/doraemon-forest-world.
Uses GitHub's REST + Git Data API (no local git.exe required).
Reads token from GITHUB_TOKEN environment variable or ~/.github_deploy_token.
"""

import base64
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

OWNER = "GaneshPatelMumbai"
REPO = "doraemon-forest-world"
BRANCH = "main"
API = "https://api.github.com"

EXCLUDE_DIRS = {"node_modules", "dist", ".git", "__pycache__"}
EXCLUDE_FILES = {".DS_Store"}


def get_token() -> str:
    tok = os.environ.get("GITHUB_TOKEN", "").strip()
    if tok:
        return tok
    token_file = Path.home() / ".github_deploy_token"
    if token_file.exists():
        return token_file.read_text(encoding="utf-8").strip()
    raise RuntimeError("GITHUB_TOKEN environment variable not set.")


def api_req(method: str, path: str, token: str, body=None):
    url = f"{API}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "doraemon-forest-world-deployer",
    }
    if data is not None:
        headers["Content-Type"] = "application/json"

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            err_json = json.loads(raw)
        except Exception:
            err_json = {"message": raw}
        return e.code, err_json


def collect_project_files(root: Path):
    files = []
    for p in sorted(root.rglob("*")):
        if p.is_dir():
            continue
        rel = p.relative_to(root)
        if any(part in EXCLUDE_DIRS for part in rel.parts):
            continue
        if p.name in EXCLUDE_FILES or p.name.startswith(".env"):
            continue
        files.append((rel.as_posix(), p))
    return files


def main():
    commit_msg = " ".join(sys.argv[1:]).strip() or "Deploy Doraemon: 3D Forest Odyssey"
    token = get_token()
    project_root = Path(__file__).resolve().parent.parent

    # 1. Verify authenticated user
    code, user = api_req("GET", "/user", token)
    if code != 200:
        raise RuntimeError(f"GitHub auth failed ({code}): {user}")
    login = user.get("login", OWNER)
    print(f"[OK] Authenticated as GitHub user: {login}")

    # 2. Ensure repository exists
    code, repo_info = api_req("GET", f"/repos/{login}/{REPO}", token)
    if code == 404:
        print(f"[..] Creating public repository {login}/{REPO}...")
        code, repo_info = api_req(
            "POST",
            "/user/repos",
            token,
            {
                "name": REPO,
                "description": "3D Open-World Forest Exploration & Gadget Survival Game starring Doraemon (Three.js + glTF 2.0)",
                "private": False,
                "auto_init": True,
                "homepage": f"https://{login.lower()}.github.io/{REPO}/",
            },
        )
        if code not in (200, 201):
            raise RuntimeError(f"Failed to create repo ({code}): {repo_info}")
        time.sleep(1.5)
    elif code != 200:
        raise RuntimeError(f"Failed to check repo ({code}): {repo_info}")
    else:
        print(f"[OK] Repository exists: https://github.com/{login}/{REPO}")

    # 3. Get current main branch SHA (or initialize if empty)
    code, ref_info = api_req("GET", f"/repos/{login}/{REPO}/git/ref/heads/{BRANCH}", token)
    if code == 404 or code == 409:
        # Repo is empty; seed with README via Contents API
        readme_b64 = base64.b64encode((project_root / "README.md").read_bytes()).decode("ascii")
        c_code, c_res = api_req(
            "PUT",
            f"/repos/{login}/{REPO}/contents/README.md",
            token,
            {"message": "Initialize repository", "content": readme_b64, "branch": BRANCH},
        )
        if c_code not in (200, 201):
            raise RuntimeError(f"Failed to initialize empty repo ({c_code}): {c_res}")
        time.sleep(1.0)
        code, ref_info = api_req("GET", f"/repos/{login}/{REPO}/git/ref/heads/{BRANCH}", token)

    if code != 200:
        raise RuntimeError(f"Failed to read branch ref ({code}): {ref_info}")

    parent_sha = ref_info["object"]["sha"]

    # 4. Upload all project files as Git blobs
    files = collect_project_files(project_root)
    print(f"[..] Uploading {len(files)} files to {login}/{REPO} ({BRANCH})...")
    tree_entries = []
    for rel_path, abs_path in files:
        content_b64 = base64.b64encode(abs_path.read_bytes()).decode("ascii")
        b_code, b_res = api_req(
            "POST",
            f"/repos/{login}/{REPO}/git/blobs",
            token,
            {"content": content_b64, "encoding": "base64"},
        )
        if b_code not in (200, 201):
            raise RuntimeError(f"Blob upload failed for {rel_path} ({b_code}): {b_res}")
        tree_entries.append({
            "path": rel_path,
            "mode": "100644",
            "type": "blob",
            "sha": b_res["sha"],
        })

    # 5. Create Git tree, commit, and fast-forward main
    t_code, t_res = api_req("POST", f"/repos/{login}/{REPO}/git/trees", token, {"tree": tree_entries})
    if t_code not in (200, 201):
        raise RuntimeError(f"Tree creation failed ({t_code}): {t_res}")

    cm_code, cm_res = api_req(
        "POST",
        f"/repos/{login}/{REPO}/git/commits",
        token,
        {"message": commit_msg, "tree": t_res["sha"], "parents": [parent_sha]},
    )
    if cm_code not in (200, 201):
        raise RuntimeError(f"Commit creation failed ({cm_code}): {cm_res}")

    u_code, u_res = api_req(
        "PATCH",
        f"/repos/{login}/{REPO}/git/refs/heads/{BRANCH}",
        token,
        {"sha": cm_res["sha"], "force": True},
    )
    if u_code != 200:
        raise RuntimeError(f"Branch update failed ({u_code}): {u_res}")

    print(f"[OK] Pushed commit {cm_res['sha'][:7]} -> https://github.com/{login}/{REPO}")

    # 6. Enable GitHub Pages (GitHub Actions workflow mode)
    p_code, p_res = api_req(
        "POST",
        f"/repos/{login}/{REPO}/pages",
        token,
        {"build_type": "workflow"},
    )
    if p_code in (200, 201):
        print("[OK] Enabled GitHub Pages (GitHub Actions workflow)")
    elif p_code == 409:
        api_req("PUT", f"/repos/{login}/{REPO}/pages", token, {"build_type": "workflow"})
        print("[OK] GitHub Pages already configured (workflow mode)")
    else:
        print(f"[WARN] Pages setup returned {p_code}: {p_res}")

    # 7. Trigger workflow_dispatch just in case push event raced with Pages enablement
    time.sleep(1.5)
    api_req("POST", f"/repos/{login}/{REPO}/actions/workflows/deploy.yml/dispatches", token, {"ref": BRANCH})

    live_url = f"https://{login.lower()}.github.io/{REPO}/"
    print(f"[DONE] Live GitHub Pages URL: {live_url}")


if __name__ == "__main__":
    main()
