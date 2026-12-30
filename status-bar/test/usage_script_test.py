import importlib.util
import json
import os
import stat
import tempfile
import unittest
from unittest import mock

USAGE_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "usage.py"))
_SPEC = importlib.util.spec_from_file_location("status_bar_usage", USAGE_PATH)
assert _SPEC is not None and _SPEC.loader is not None
usage = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(usage)


class SaveCodexCredentialTests(unittest.TestCase):
    def test_preserves_other_entries_sets_0600_and_uses_given_key(self):
        with tempfile.TemporaryDirectory() as tmp:
            auth_path = os.path.join(tmp, "auth.json")
            original = {
                "openrouter": {"key": "sk-or-keep"},
                "anthropic": {"access": "ant-keep"},
                "openai-codex": {"access": "old-codex", "refresh": "r-old", "expires": 1},
            }
            with open(auth_path, "w") as f:
                json.dump(original, f)
            os.chmod(auth_path, 0o644)

            updated_codex = {"access": "new-codex", "refresh": "r-new", "expires": 999}
            usage.save_codex_credential(auth_path, updated_codex, "openai-codex")

            mode = stat.S_IMODE(os.stat(auth_path).st_mode)
            self.assertEqual(mode, 0o600)
            with open(auth_path) as f:
                saved = json.load(f)
            self.assertEqual(saved["openrouter"], {"key": "sk-or-keep"})
            self.assertEqual(saved["anthropic"], {"access": "ant-keep"})
            self.assertEqual(saved["openai-codex"], updated_codex)
            self.assertNotIn("chatgpt", saved)

            updated_chatgpt = {"access": "new-chatgpt", "refresh": "r-cg", "expires": 1000}
            usage.save_codex_credential(auth_path, updated_chatgpt, "chatgpt")
            with open(auth_path) as f:
                saved = json.load(f)
            self.assertEqual(saved["chatgpt"], updated_chatgpt)
            self.assertEqual(saved["openai-codex"], updated_codex)
            self.assertEqual(saved["openrouter"], {"key": "sk-or-keep"})

    def test_refuses_and_leaves_file_untouched_when_unparseable_or_non_object(self):
        with tempfile.TemporaryDirectory() as tmp:
            for name, raw in (("broken.json", "{not valid json"), ("list.json", '["a", "b"]')):
                with self.subTest(name=name):
                    auth_path = os.path.join(tmp, name)
                    with open(auth_path, "w") as f:
                        f.write(raw)
                    with self.assertRaisesRegex(RuntimeError, "refusing to overwrite"):
                        usage.save_codex_credential(auth_path, {"access": "new"}, "chatgpt")
                    with open(auth_path) as f:
                        self.assertEqual(f.read(), raw)

    def test_refuses_when_store_missing(self):
        with tempfile.TemporaryDirectory() as tmp:
            missing = os.path.join(tmp, "missing.json")
            with self.assertRaisesRegex(RuntimeError, "refusing to overwrite"):
                usage.save_codex_credential(missing, {"access": "new"}, "chatgpt")
            self.assertFalse(os.path.exists(missing))


class RefreshCodexLockTests(unittest.TestCase):
    def test_returns_fresh_entry_reread_under_lock_without_refreshing(self):
        with tempfile.TemporaryDirectory() as tmp:
            auth_path = os.path.join(tmp, "auth.json")
            future = usage.now_ms() + 3_600_000
            fresh_entry = {"access": "already-refreshed", "refresh": "r2", "expires": future}
            with open(auth_path, "w") as f:
                json.dump({"chatgpt": fresh_entry, "other": {"k": 1}}, f)

            stale_entry = {"access": "stale-token", "refresh": "r1", "expires": 1}
            with mock.patch.object(usage.urllib.request, "urlopen", side_effect=AssertionError("must not call network")):
                result = usage.refresh_codex(stale_entry, auth_path, "chatgpt")

            self.assertEqual(result, fresh_entry)
            self.assertFalse(os.path.exists(auth_path + ".lock"))

    def test_raises_when_lock_held_and_preserves_existing_lock(self):
        with tempfile.TemporaryDirectory() as tmp:
            auth_path = os.path.join(tmp, "auth.json")
            with open(auth_path, "w") as f:
                json.dump({"chatgpt": {"access": "stale", "refresh": "r1", "expires": 1}}, f)
            lock_path = auth_path + ".lock"
            os.mkdir(lock_path)

            with self.assertRaisesRegex(RuntimeError, "credential store is being refreshed"):
                usage.refresh_codex({"access": "stale", "refresh": "r1", "expires": 1}, auth_path, "chatgpt")
            self.assertTrue(os.path.isdir(lock_path))


class CodexCredentialTests(unittest.TestCase):
    def test_reads_chatgpt_and_openai_codex_entries(self):
        with tempfile.TemporaryDirectory() as tmp:
            auth_path = os.path.join(tmp, "auth.json")
            cfg_path = os.path.join(tmp, "status-bar.json")
            with open(cfg_path, "w") as f:
                json.dump({"authFile": auth_path}, f)

            with mock.patch.dict(os.environ, {"STATUS_BAR_CONFIG": cfg_path}, clear=False):
                with open(auth_path, "w") as f:
                    json.dump({"chatgpt": {"access": "cg-tok"}, "openai-codex": {"access": "oc-tok"}}, f)
                entry, path, key = usage.codex_credential()
                self.assertEqual((entry, path, key), ({"access": "cg-tok"}, auth_path, "chatgpt"))

                with open(auth_path, "w") as f:
                    json.dump({"openai-codex": {"access": "oc-tok"}}, f)
                entry, path, key = usage.codex_credential()
                self.assertEqual((entry, path, key), ({"access": "oc-tok"}, auth_path, "openai-codex"))

    def test_errors_when_auth_file_unset_or_entry_missing(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg_path = os.path.join(tmp, "status-bar.json")
            with open(cfg_path, "w") as f:
                json.dump({}, f)
            with mock.patch.dict(os.environ, {"STATUS_BAR_CONFIG": cfg_path}, clear=False):
                with self.assertRaisesRegex(RuntimeError, "set authFile"):
                    usage.codex_credential()

            auth_path = os.path.join(tmp, "auth.json")
            with open(auth_path, "w") as f:
                json.dump({"openrouter": {"key": "sk-or-1"}}, f)
            with open(cfg_path, "w") as f:
                json.dump({"authFile": auth_path}, f)
            with mock.patch.dict(os.environ, {"STATUS_BAR_CONFIG": cfg_path}, clear=False):
                with self.assertRaisesRegex(RuntimeError, "no ChatGPT credentials in authFile"):
                    usage.codex_credential()


class TokenValidationAndScrubbingTests(unittest.TestCase):
    def test_openrouter_rejects_whitespace_and_control_chars(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg_path = os.path.join(tmp, "status-bar.json")
            with open(cfg_path, "w") as f:
                json.dump({}, f)

            for bad in ("sk-or-123\nX-Injected: 1", "sk-or-123 abc", "sk-or-123\r", "sk-or-123\x01"):
                with self.subTest(env_bad=bad):
                    with mock.patch.dict(
                        os.environ, {"OPENROUTER_API_KEY": bad, "STATUS_BAR_CONFIG": cfg_path}, clear=False
                    ):
                        with self.assertRaisesRegex(RuntimeError, "characters a key cannot have"):
                            usage.openrouter_key()

            for bad in ("sk-or-cfg\nline2", "sk-or-cfg\x00null"):
                with self.subTest(cfg_bad=bad):
                    with open(cfg_path, "w") as f:
                        json.dump({"openrouterApiKey": bad}, f)
                    with mock.patch.dict(
                        os.environ, {"OPENROUTER_API_KEY": "", "STATUS_BAR_CONFIG": cfg_path}, clear=False
                    ):
                        with self.assertRaisesRegex(RuntimeError, "characters a key cannot have"):
                            usage.openrouter_key()

    def test_chatgpt_rejects_whitespace_in_access_token(self):
        with tempfile.TemporaryDirectory() as tmp:
            auth_path = os.path.join(tmp, "auth.json")
            cfg_path = os.path.join(tmp, "status-bar.json")
            with open(cfg_path, "w") as f:
                json.dump({"authFile": auth_path}, f)
            with open(auth_path, "w") as f:
                json.dump({"chatgpt": {"access": "secret-token\nInjected: yes"}}, f)
            with mock.patch.dict(os.environ, {"STATUS_BAR_CONFIG": cfg_path}, clear=False):
                with self.assertRaisesRegex(RuntimeError, "characters a token cannot have") as ctx:
                    usage.codex_credential()
                self.assertNotIn("secret-token", str(ctx.exception))

    def test_scrub_error_collapses_whitespace_and_truncates(self):
        raw = RuntimeError("first line\n\tsecond\x00line   " + "a" * 200)
        scrubbed = usage.scrub_error(raw)
        self.assertNotIn("\n", scrubbed)
        self.assertNotIn("\t", scrubbed)
        self.assertNotIn("\x00", scrubbed)
        self.assertLessEqual(len(scrubbed), 160)
        self.assertTrue(scrubbed.startswith("first line second line "))
        self.assertTrue(scrubbed.endswith("…"))

    def test_fetch_scrubs_provider_errors(self):
        def boom():
            raise RuntimeError("boom\n\t" + "x" * 200)

        with mock.patch.dict(usage.PROVIDERS, {"only": boom}, clear=True):
            result = usage.fetch()
        err = result["providers"]["only"]["error"]
        self.assertNotIn("\n", err)
        self.assertNotIn("\t", err)
        self.assertLessEqual(len(err), 160)
        self.assertTrue(err.startswith("boom "))
        self.assertTrue(err.endswith("…"))


class ShownTests(unittest.TestCase):
    def test_resets_past_windows_and_keeps_future_windows(self):
        now = 1_000_000
        snapshot = {
            "at": 900_000,
            "providers": {
                "claude": {
                    "at": 900_000,
                    "windows": [
                        {"name": "5h", "used": 0.82, "resetsAt": 999_000},
                        {"name": "7d", "used": 0.45, "resetsAt": 2_000_000},
                    ],
                },
                "antigravity": {
                    "at": 900_000,
                    "windows": [
                        {"name": "5h", "group": "Gemini Models", "used": 0.5, "resetsAt": 1_000_000},
                    ],
                },
                "openrouter": {"error": "offline"},
            },
        }
        result = usage.shown(snapshot, now=now)
        self.assertEqual(
            result["providers"]["claude"]["windows"],
            [
                {"name": "5h", "used": 0, "estimated": True},
                {"name": "7d", "used": 0.45, "resetsAt": 2_000_000},
            ],
        )
        self.assertEqual(
            result["providers"]["antigravity"]["windows"],
            [{"name": "5h", "group": "Gemini Models", "used": 0, "estimated": True}],
        )
        self.assertEqual(result["providers"]["openrouter"], {"error": "offline"})


class ParseAgyUsageTests(unittest.TestCase):
    def test_parses_groups_orders_windows_skips_excluded_group(self):
        sample = "\n".join([
            "### Account",
            "Plan: Pro",
            "",
            "### Quota Limits",
            "- **Gemini Models**",
            "  - **Weekly Limit:** 70% remaining (resets Jan 5, 2027, 00:00 UTC)",
            "  - **Five Hour Limit:** 85% remaining (resets Dec 30, 2026, 20:00 UTC)",
            "- **Claude and GPT Models**",
            "  - **Five Hour Limit:** 50% remaining (resets Dec 30, 2026, 20:00 UTC)",
            "- **Other Models**",
            "  - **Custom Bucket:** 40% remaining",
            "",
            "### Footer",
            "Done",
        ])
        windows = usage.parse_agy_usage(sample)
        self.assertEqual(
            windows,
            [
                {"name": "5h", "used": 0.15, "group": "Gemini Models", "resetsAt": 1798660800000},
                {"name": "7d", "used": 0.30, "group": "Gemini Models", "resetsAt": 1799107200000},
                {"name": "Custom Bucket", "used": 0.60, "group": "Other Models"},
            ],
        )

    def test_raises_when_no_quota_buckets(self):
        with self.assertRaisesRegex(RuntimeError, "no quota buckets"):
            usage.parse_agy_usage("### Account\nNothing here\n")


if __name__ == "__main__":
    unittest.main()
