#!/usr/bin/env python3
"""One-time recovery of the seven already-verified 0.1.0 CI build artifacts.

This cannot select arbitrary releases or CI inputs. Preserve the tagged binaries,
original tag/notes/signing evidence, and raw GitHub archive digests.
"""
import hashlib
import json
import pathlib
import re
import shutil
import stat
import subprocess
import tempfile
import zipfile

REPO = "yaoshining/y3code"
TAG = "v0.1.0"
REVISION = "e2693474d6dc069b04e14585329af7768449f9e2"
RUN_ID = 52672597842
ATTEMPT = 2
REPO_ID = 1470992044
# Immutable artifact IDs, ZIP sizes and digests from the actual production run.
ARTIFACTS = {
    "android": (18211563459, 111593988, "0ad04cbe5e20603df3186c57ef1205fdea665bcfa73d794843e7f4f19aa780a5"),
    "mac-arm64": (18210860309, 645541533, "58608e46c42dc865d8f3027df4253111cc05077c161386732f0b7af09e4f828a"),
    "mac-x64": (18210603120, 620021907, "9c1befb58c00446e4356b0804e4ab5952cecd5fd7fc183d06923ec3cf1e16f66"),
    "windows-x64": (18210162286, 243793325, "a813be28c04486f106e5b528a4595d62a24869a1fa653c024df1408cdb3d6aa5"),
    "windows-arm64": (18209993166, 225884173, "139882e13cc8dd7849f37b556c686381d28f68ddb555bb9afd1fe84925351b03"),
    "linux-x64": (18209853583, 501369457, "81f2bce553aaf2f59fcfb586f4f39fc02c4a766bca2f19b7f015439b067b5dd4"),
    "linux-arm64": (18208914320, 468615880, "737dd7b069da84a1433a93dc38b181a9b235e111ed22d24f1a870bce93497081"),
}
ANDROID_CERT = "676ea775924678e003df00b5f4ba17bbe9ecc16afbf9aa851f01e3c4cdfa2e26"
WINDOWS_CERT = "cad96e30a66c0a7051736b5a95c17536d40ee55f4037c7af9c44809d4f1feef8"
QUALITY = {
    "quality / " + name for name in (
        "Changes", "Lint", "Release contract", "Rust", "Test",
        "Release Smoke", "Mobile Native Static Analysis", "Build and Typecheck",
        "Test Web 1", "Test Web 2", "Check",
        *(f"Test Server {n}" for n in range(1, 9)),
    )
}
SUCCESS_JOBS = {"plan", "android", *QUALITY,
                *(f"Package {target}" for target in ARTIFACTS if target != "android")}
SAFE_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def api(path):
    return json.loads(subprocess.check_output(["gh", "api", f"repos/{REPO}/{path}"]))


def verify_run():
    ref = api(f"git/ref/tags/{TAG}")["object"]
    require(ref["type"] == "commit" and ref["sha"] == REVISION, "Tag changed")
    require(subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip() == REVISION,
            "Checkout is not the original tagged source")
    run = api(f"actions/runs/{RUN_ID}")
    require(run["id"] == RUN_ID and run["head_sha"] == REVISION
            and run["head_branch"] == TAG and run["event"] == "push"
            and run["path"] == ".github/workflows/y3-release.yml"
            and run["run_attempt"] == ATTEMPT and run["status"] == "completed"
            and run["conclusion"] == "failure", "Original workflow identity changed")
    result = api(f"actions/runs/{RUN_ID}/attempts/{ATTEMPT}/jobs?per_page=100")
    jobs = {job["name"]: job for job in result["jobs"]}
    require(len(jobs) == result["total_count"] == 29, "Unexpected job count/duplicate names")
    require(set(jobs) == SUCCESS_JOBS | {"publish", "sync_website"}, "Unexpected job matrix")
    require(all(jobs[name]["conclusion"] == "success" for name in SUCCESS_JOBS),
            "Original quality or package job is not successful")
    require(jobs["publish"]["conclusion"] == "failure"
            and [step["name"] for step in jobs["publish"]["steps"] if step["conclusion"] == "failure"]
            == ["Stage assets, checksums and updater metadata"]
            and jobs["sync_website"]["conclusion"] == "skipped", "Unexpected publication state")
    require(any(step["name"] == "Sign and verify Y3 Android APK" and step["conclusion"] == "success"
                for step in jobs["android"]["steps"]), "Android signature not verified")
    for target in ARTIFACTS:
        if target == "android":
            continue
        steps = jobs[f"Package {target}"]["steps"]
        require(any(step["name"] == "Build tagged desktop package" and step["conclusion"] == "success"
                    for step in steps), f"Desktop package not verified: {target}")
        if target.startswith("windows"):
            require(any(step["name"] == "Remove temporary local Windows publisher key"
                        and step["conclusion"] == "success" for step in steps),
                    f"Windows signing cleanup not verified: {target}")
    releases = api("releases?per_page=100")
    require(len(releases) < 100 and all(release["tag_name"] != TAG for release in releases),
            "Formal release already exists; refuse recovery")
    entries = [entry for entry in api(f"actions/runs/{RUN_ID}/artifacts?per_page=100")["artifacts"]
               if entry["name"].startswith("y3-release-")]
    require(len(entries) == len(ARTIFACTS), "Unexpected original release artifacts")
    for target, (artifact_id, size, digest) in ARTIFACTS.items():
        candidates = [entry for entry in entries if entry["name"] == "y3-release-" + target]
        require(len(candidates) == 1, f"Unexpected artifact count: {target}")
        entry = candidates[0]
        require(entry["id"] == artifact_id and entry["size_in_bytes"] == size
                and entry["digest"] == "sha256:" + digest and not entry["expired"]
                and entry["workflow_run"]["id"] == RUN_ID
                and entry["workflow_run"]["head_sha"] == REVISION
                and entry["workflow_run"]["head_branch"] == TAG
                and entry["workflow_run"]["repository_id"] == REPO_ID
                and entry["workflow_run"]["head_repository_id"] == REPO_ID,
                f"Artifact identity/digest changed: {target}")
    print("Original run, seven exact artifact IDs/digests, quality and signature job evidence verified.", flush=True)


def download_artifacts():
    root = pathlib.Path("release-input")
    root.mkdir()
    with tempfile.TemporaryDirectory(prefix="y3-recovery-") as scratch:
        archive = pathlib.Path(scratch, "artifact.zip")
        for target, (artifact_id, size, digest) in ARTIFACTS.items():
            destination = root / ("y3-release-" + target)
            destination.mkdir()
            with archive.open("wb") as output:
                subprocess.run(["gh", "api", f"repos/{REPO}/actions/artifacts/{artifact_id}/zip"],
                               stdout=output, check=True)
            with archive.open("rb") as source:
                actual = hashlib.file_digest(source, "sha256").hexdigest()
            require(archive.stat().st_size == size and actual == digest,
                    f"Raw downloaded ZIP digest mismatch: {target}")
            with zipfile.ZipFile(archive) as zipped:
                files = zipped.infolist()
                names = {info.filename for info in files}
                require(0 < len(files) == len(names), f"Empty or duplicate files: {target}")
                for info in files:
                    mode = info.external_attr >> 16
                    require(SAFE_NAME.fullmatch(info.filename) and not info.is_dir()
                            and not info.flag_bits & 1 and info.file_size > 0
                            and stat.S_IFMT(mode) in (0, stat.S_IFREG),
                            f"Unsafe ZIP entry: {target}")
                    with zipped.open(info) as source, (destination / info.filename).open("xb") as output:
                        shutil.copyfileobj(source, output)
            archive.unlink()
            build = json.loads((destination / "BUILD.json").read_text())
            require(build["target"] == target and build["revision"] == REVISION
                    and build["version"] == TAG[1:] and build["signingPolicy"] == "oss",
                    f"Incorrect original BUILD.json provenance: {target}")
            if target == "android":
                require(build["signing"]["certSha256"] == ANDROID_CERT
                        and build["signing"]["versionCode"] == 1000001000,
                        "Android project certificate or version code mismatch")
            if target.startswith("windows"):
                require(build["signing"]["certSha256"] == WINDOWS_CERT,
                        f"Windows project certificate mismatch: {target}")
            print(f"Verified raw archive SHA-256 and extracted original {target} artifact.", flush=True)


if __name__ == "__main__":
    verify_run()
    download_artifacts()
