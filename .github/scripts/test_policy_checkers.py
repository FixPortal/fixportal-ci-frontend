#!/usr/bin/env python3
"""Regression tests for the repository's merge-barrier policy checkers."""

import os
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
GATE_CHECKER = ROOT / ".github" / "scripts" / "assert_gate_coverage.py"
HYGIENE_CHECKER = ROOT / ".github" / "scripts" / "assert_workflow_hygiene.py"
COMPLETE_CONDITION = "always() && (needs.build.result != 'success')"


def run_gate(condition: str, run_header: str, body: str, tolerance: str = "") -> subprocess.CompletedProcess[str]:
    body = textwrap.indent(textwrap.dedent(body), " " * 10)
    if body and not body.endswith("\n"):
        body += "\n"
    workflow = textwrap.dedent(
        f"""\
        jobs:
          build:
            runs-on: ubuntu-latest
          ci-gate:
            if: always()
            needs: [build]
            runs-on: ubuntu-latest
            steps:
              - if: {condition}
                run: {run_header}
        """
    ) + body + tolerance
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "ci.yml"
        path.write_text(workflow, encoding="utf-8")
        env = os.environ.copy()
        for name in ("GATE_JOB", "GATE_EXEMPT", "GATE_CONDITIONAL_EXEMPT", "GATE_FILE_EXEMPT"):
            env.pop(name, None)
        return subprocess.run(
            [sys.executable, str(GATE_CHECKER), str(path)],
            cwd=ROOT,
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )


def assert_refused(case: unittest.TestCase, result: subprocess.CompletedProcess[str]) -> None:
    # A refusal is the checker reporting a finding, not a crash: a traceback also exits 1.
    case.assertEqual(result.returncode, 1, result.stdout + result.stderr)
    case.assertNotIn("Traceback", result.stderr)
    case.assertIn("ci.yml: ", result.stderr)


class GateCoverageTests(unittest.TestCase):
    def test_fixture_ignores_ambient_gate_job(self):
        with patch.dict(os.environ, {"GATE_JOB": "wrong-gate"}):
            result = run_gate(COMPLETE_CONDITION, "|", "exit 1")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_documented_compound_failures_allow_redirection(self):
        bodies = (
            'echo "bad"; exit 1 >&2',
            'echo "bad" && exit 1 2>/dev/null',
        )
        for body in bodies:
            with self.subTest(body=body):
                result = run_gate(COMPLETE_CONDITION, "|", body)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_a_test_guarding_the_exit_is_refused(self):
        """The `if <test>; then exit 1; fi` spellings EXIT ZERO when their test fails.

        They were carried as a stated residual in the checker until the estate was
        measured and no gate used them; canonical then removed them, so the two forms
        that used to sit in the tuple above are now refused. Pinned as a refusal rather
        than deleted, because a silent deletion looks identical to a test that was
        dropped for being inconvenient.
        """
        bodies = (
            'if [ -n "$x" ]; then echo "bad"; exit 1 >&2; fi',
            'if [ -n "$x" ]; then exit 1 >&2; fi',
        )
        for body in bodies:
            with self.subTest(body=body):
                result = run_gate(COMPLETE_CONDITION, "|", body)
                assert_refused(self, result)

    def test_escaped_quote_outside_a_string_does_not_hide_the_exit(self):
        # Under bash `\"` is a literal quote, so `exit 1` still runs. The shell is named:
        # with no shell key the checker reads the body under pwsh as well, where it is not.
        result = run_gate(COMPLETE_CONDITION, "|", r'echo \"; exit 1', "        shell: bash\n")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_escaped_quote_is_refused_when_the_shell_could_be_pwsh(self):
        # pwsh does not escape with `\`, so the string runs on and swallows `; exit 1`:
        # the step would exit zero on a pwsh runner (canonical gate checker, review M1).
        result = run_gate(COMPLETE_CONDITION, "|", r'echo \"; exit 1')
        assert_refused(self, result)

    def test_shell_parameter_length_is_not_stripped_as_a_comment(self):
        # The vehicle changed, not the assertion: this pins comment stripping, and it
        # used to ride on an `if ... fi` body that the checker no longer accepts. The
        # unquoted `${#x}` is the part under test and is unchanged.
        result = run_gate(
            COMPLETE_CONDITION,
            "|",
            'echo len=${#x} && exit 1',
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_impossible_result_condition_is_rejected(self):
        result = run_gate(
            "${{ false && contains(needs.*.result, 'failure') }}",
            "|",
            "exit 1",
        )
        assert_refused(self, result)

    def test_supported_result_conditions_are_accepted(self):
        conditions = (
            "contains(needs.*.result, 'failure') || contains(needs.*.result, 'cancelled')",
            "needs.build.result != 'success'",
            "needs['build'].result != 'success'",
            "needs.build.result != 'success' && needs.build.result != 'skipped'",
            "TRUE && needs.build.result != 'success'",
        )
        for condition in conditions:
            with self.subTest(condition=condition):
                result = run_gate(f"always() && ({condition})", "|", "exit 1")
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_gate_contract_requires_explicit_status_override(self):
        result = run_gate("needs.build.result != 'success'", "|", "exit 1")
        assert_refused(self, result)

    def test_multiline_continue_on_error_cannot_hide_a_non_failing_gate(self):
        for header in ("", ">-", "|-"):
            for value, expected in (("true", 1), ("false", 0), ("FALSE", 0)):
                with self.subTest(header=header, value=value):
                    result = run_gate(
                        COMPLETE_CONDITION,
                        "exit 1",
                        "",
                        f"        continue-on-error: {header}\n          {value}\n",
                    )
                    self.assertEqual(result.returncode, expected, result.stdout + result.stderr)

    def test_tolerance_follows_a_nonempty_run_body(self):
        for body in ("exit 1", "exit 1\n"):
            for value, expected in (("true", 1), ("false", 0)):
                with self.subTest(body=body, value=value):
                    result = run_gate(
                        COMPLETE_CONDITION, "|", body,
                        f"        continue-on-error: {value}\n",
                    )
                    self.assertEqual(result.returncode, expected, result.stdout + result.stderr)

    def test_each_dependency_must_cover_failure_and_cancellation(self):
        conditions = (
            "contains(needs.*.result, 'failure')",
            "contains(needs.*.result, 'cancelled')",
        )
        for condition in conditions:
            with self.subTest(condition=condition):
                result = run_gate(condition, "|", "exit 1")
                assert_refused(self, result)

    def test_folded_run_body_is_rejected(self):
        result = run_gate(
            COMPLETE_CONDITION,
            ">",
            "echo gate\nexit 1",
        )
        assert_refused(self, result)

    def test_exit_status_wrapping_to_zero_is_rejected(self):
        accepted = run_gate(COMPLETE_CONDITION, "|", "exit 255")
        self.assertEqual(accepted.returncode, 0, accepted.stdout + accepted.stderr)
        result = run_gate(COMPLETE_CONDITION, "|", "exit 256")
        assert_refused(self, result)


class WorkflowHygieneTests(unittest.TestCase):
    def test_local_docker_action_image_must_be_pinned(self):
        # "Dockerfile" is only exempt when it resolves to an actual file next to
        # action.yml -- otherwise a registry reference sharing that basename
        # (e.g. myregistry.example.com/Dockerfile) would wrongly read as a local
        # build. A registry-lookalike case proves that: same basename as the
        # exempt case, no local Dockerfile on disk, still must be pin-checked.
        cases = (
            ("docker://alpine:latest", 1, False),
            ("alpine:latest", 1, False),
            ("myregistry.example.com/Dockerfile", 1, False),
            ("Dockerfile", 0, True),
        )
        for image, expected_code, write_dockerfile in cases:
            with self.subTest(image=image), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                workflows = root / ".github" / "workflows"
                action = root / ".github" / "actions" / "local"
                workflows.mkdir(parents=True)
                action.mkdir(parents=True)
                (workflows / "ci.yml").write_text(
                    textwrap.dedent(
                        """\
                        on: push
                        permissions: {}
                        jobs:
                          test:
                            runs-on: ubuntu-latest
                            steps:
                              - uses: ./.github/actions/local
                        """
                    ),
                    encoding="utf-8",
                )
                (action / "action.yml").write_text(
                    textwrap.dedent(
                        f"""\
                        name: Local Docker action
                        runs:
                          using: docker
                          image: {image}
                        """
                    ),
                    encoding="utf-8",
                )
                if write_dockerfile:
                    (action / "Dockerfile").write_text("FROM scratch\n", encoding="utf-8")
                result = subprocess.run(
                    [sys.executable, str(HYGIENE_CHECKER)],
                    cwd=root,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(result.returncode, expected_code, result.stdout + result.stderr)
                if expected_code:
                    self.assertIn(image, result.stdout)


if __name__ == "__main__":
    unittest.main()
