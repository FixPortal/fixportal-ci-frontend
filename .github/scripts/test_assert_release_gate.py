#!/usr/bin/env python3
import unittest

from pathlib import Path

from assert_release_gate import (
    validate_release_dependency,
    validate_release_gate,
    validate_tag_reachability,
    validate_verify_gate,
)

RELEASE_WORKFLOW = (Path(__file__).parents[1] / "workflows" / "release.yml").read_text(encoding="utf-8")


REQUIRED_COMMANDS = (
    "node scripts/release-tag.mjs",
    "npm run verify",
    "npm run test:backend-contract -- .contract/backend/contracts/dashboard-snapshot.v1.json",
    "npx playwright install --with-deps chromium",
    "npm run test:e2e",
    "npm run test:package",
    "npm run test:container",
    "npm publish --provenance -w @fix-portal/ci-frontend",
)


PACKAGE_MANIFESTS = {
    "root": {
        "name": "root",
        "scripts": {
            "verify": "npm audit --omit=dev --audit-level=high && npm run format && npm run lint && npm run test && npm run test:scripts && npm run typecheck -w @fix-portal/ci-frontend && npm run coverage -w @fix-portal/ci-frontend && npm run build:lib && npm run build:app",
            "format": "prettier --check .",
            "lint": "eslint . --max-warnings=35",
            "test": "npm run test --workspaces --if-present",
            "test:scripts": "node --test scripts/*.test.mjs",
            "build:lib": "npm run build -w @fix-portal/ci-frontend",
            "build:app": "npm run build -w dashboard",
        },
    },
    "@fix-portal/ci-frontend": {
        "name": "@fix-portal/ci-frontend",
        "scripts": {
            "test": "vitest run",
            "typecheck": "tsc --noEmit",
            "coverage": "vitest run --coverage",
            "build": "tsup",
        },
    },
    "dashboard": {
        "name": "dashboard",
        "scripts": {"test": "vitest run", "build": "tsc --noEmit && vite build"},
    },
}


def workflow(commands):
    steps = "\n".join(
        f"      - name: Step {index}\n        run: {command}"
        for index, command in enumerate(commands, 1)
    )
    return f"""name: Release
on:
  push:
    tags: ['v*']
jobs:
  quality:
    name: Full CI
    uses: ./.github/workflows/ci.yml
  publish:
    name: Publish Package (npm)
    needs: quality
    runs-on: ubuntu-latest
    steps:
{steps}
"""


class ReleaseGatePolicyTests(unittest.TestCase):
    def test_verify_reaches_each_substantive_nested_gate(self):
        self.assertEqual(validate_verify_gate(PACKAGE_MANIFESTS), [])

    def test_verify_rejects_removed_or_loosened_warning_cap(self):
        for command in ("eslint .", "eslint . --max-warnings=36", "eslint . --max-warnings=-1"):
            with self.subTest(command=command):
                manifests = {
                    **PACKAGE_MANIFESTS,
                    "root": {
                        **PACKAGE_MANIFESTS["root"],
                        "scripts": {**PACKAGE_MANIFESTS["root"]["scripts"], "lint": command},
                    },
                }
                self.assertEqual(validate_verify_gate(manifests), ["invalid-verify-gate: root:lint"])

    def test_verify_rejects_a_format_script_that_writes_instead_of_checking(self):
        manifests = {
            **PACKAGE_MANIFESTS,
            "root": {
                **PACKAGE_MANIFESTS["root"],
                "scripts": {**PACKAGE_MANIFESTS["root"]["scripts"], "format": "prettier --write ."},
            },
        }

        self.assertEqual(validate_verify_gate(manifests), ["invalid-verify-gate: root:format"])

    def test_verify_rejects_a_verify_script_without_the_format_step(self):
        manifests = {
            **PACKAGE_MANIFESTS,
            "root": {
                **PACKAGE_MANIFESTS["root"],
                "scripts": {
                    **PACKAGE_MANIFESTS["root"]["scripts"],
                    "verify": PACKAGE_MANIFESTS["root"]["scripts"]["verify"].replace(
                        "npm run format && ", ""
                    ),
                },
            },
        }

        self.assertEqual(validate_verify_gate(manifests), ["missing-verify-gate: root:format"])

    def test_verify_rejects_a_missing_nested_gate(self):
        manifests = {
            **PACKAGE_MANIFESTS,
            "@fix-portal/ci-frontend": {
                **PACKAGE_MANIFESTS["@fix-portal/ci-frontend"],
                "scripts": {
                    **PACKAGE_MANIFESTS["@fix-portal/ci-frontend"]["scripts"],
                },
            },
        }
        del manifests["@fix-portal/ci-frontend"]["scripts"]["build"]

        findings = validate_verify_gate(manifests)

        self.assertEqual(findings, ["missing-verify-gate: @fix-portal/ci-frontend:build"])

    def test_verify_rejects_a_present_but_gutted_nested_gate(self):
        manifests = {
            **PACKAGE_MANIFESTS,
            "root": {
                **PACKAGE_MANIFESTS["root"],
                "scripts": {**PACKAGE_MANIFESTS["root"]["scripts"], "lint": "echo ok"},
            },
        }

        findings = validate_verify_gate(manifests)

        self.assertEqual(findings, ["invalid-verify-gate: root:lint"])

    def test_verify_rejects_a_nested_gate_whose_failure_is_ignored(self):
        manifests = {
            **PACKAGE_MANIFESTS,
            "root": {
                **PACKAGE_MANIFESTS["root"],
                "scripts": {
                    **PACKAGE_MANIFESTS["root"]["scripts"],
                    "verify": PACKAGE_MANIFESTS["root"]["scripts"]["verify"].replace(
                        "npm run lint", "npm run lint || true"
                    ),
                },
            },
        }

        findings = validate_verify_gate(manifests)

        self.assertEqual(findings, ["parse-error: unsupported npm run options: npm run lint || true"])

    def test_verify_rejects_a_missing_audit_segment(self):
        manifests = {
            **PACKAGE_MANIFESTS,
            "root": {
                **PACKAGE_MANIFESTS["root"],
                "scripts": {
                    **PACKAGE_MANIFESTS["root"]["scripts"],
                    "verify": PACKAGE_MANIFESTS["root"]["scripts"]["verify"].replace(
                        "npm audit --omit=dev --audit-level=high && ", ""
                    ),
                },
            },
        }

        findings = validate_verify_gate(manifests)

        self.assertEqual(findings, ["missing-verify-audit: npm audit --omit=dev --audit-level=high"])

    def test_accepts_the_complete_ordered_release_gate(self):
        self.assertEqual(validate_release_gate(workflow(REQUIRED_COMMANDS)), [])
        self.assertEqual(validate_release_dependency(workflow(REQUIRED_COMMANDS)), [])

    def test_rejects_publish_without_the_full_ci_dependency(self):
        detached = workflow(REQUIRED_COMMANDS).replace("    needs: quality\n", "")

        self.assertEqual(
            validate_release_dependency(detached),
            ["missing-quality-dependency: publish must need quality"],
        )

    def test_rejects_replacing_the_full_ci_workflow(self):
        replaced = workflow(REQUIRED_COMMANDS).replace(
            "uses: ./.github/workflows/ci.yml", "uses: ./.github/workflows/release-smoke.yml"
        )

        self.assertEqual(
            validate_release_dependency(replaced),
            ["invalid-quality-workflow: expected ./.github/workflows/ci.yml"],
        )

    def test_rejects_tolerated_full_ci_failures(self):
        tolerated = workflow(REQUIRED_COMMANDS).replace(
            "    uses: ./.github/workflows/ci.yml\n",
            "    uses: ./.github/workflows/ci.yml\n    continue-on-error: true\n",
        )

        self.assertEqual(
            validate_release_dependency(tolerated),
            ["tolerated-quality-job: quality must not tolerate CI failures"],
        )

    def test_rejects_publish_bypassing_a_failed_full_ci_job(self):
        bypassed = workflow(REQUIRED_COMMANDS).replace(
            "    needs: quality\n", "    needs: quality\n    if: always()\n"
        )

        self.assertEqual(
            validate_release_dependency(bypassed),
            ["conditional-publish-job: publish must not bypass a failed quality job"],
        )

    def test_reports_each_missing_command_independently(self):
        for removed in REQUIRED_COMMANDS:
            with self.subTest(removed=removed):
                missing = workflow([command for command in REQUIRED_COMMANDS if command != removed])
                self.assertNotIn(f"run: {removed}", missing)

                findings = validate_release_gate(missing)

                self.assertEqual(findings, [f"missing-command: {removed}"])
                self.assertFalse(any(finding.startswith("publish-before-verification:") for finding in findings))

    def test_reports_publish_before_verification_independently(self):
        reordered = [*REQUIRED_COMMANDS]
        publish = reordered.pop()
        reordered.insert(-1, publish)
        malformed = workflow(reordered)
        self.assertLess(malformed.index(publish), malformed.index("npm run test:container"))

        findings = validate_release_gate(malformed)

        self.assertEqual(len(findings), 1)
        self.assertTrue(findings[0].startswith("publish-before-verification:"), findings)

    def test_rejects_an_always_condition_on_publish(self):
        guarded_publish = workflow(REQUIRED_COMMANDS).replace(
            "        run: npm publish --provenance -w @fix-portal/ci-frontend",
            "        if: always()\n        run: npm publish --provenance -w @fix-portal/ci-frontend",
        )

        findings = validate_release_gate(guarded_publish)

        self.assertEqual(findings, ["conditional-command: npm publish --provenance -w @fix-portal/ci-frontend"])

    def test_rejects_continue_on_error_on_verification(self):
        tolerated_verification = workflow(REQUIRED_COMMANDS).replace(
            "        run: npm run verify",
            "        continue-on-error: true\n        run: npm run verify",
        )

        findings = validate_release_gate(tolerated_verification)

        self.assertEqual(findings, ["conditional-command: npm run verify"])

    def test_rejects_publish_when_a_non_command_step_follows_it(self):
        publish_not_last = workflow(REQUIRED_COMMANDS).replace(
            "        run: npm publish --provenance -w @fix-portal/ci-frontend",
            "        run: npm publish --provenance -w @fix-portal/ci-frontend\n      - uses: actions/cache@v4",
        )

        findings = validate_release_gate(publish_not_last)

        self.assertEqual(len(findings), 1)
        self.assertTrue(findings[0].startswith("publish-before-verification:"), findings)

    def test_fails_closed_when_the_workflow_shape_cannot_be_parsed(self):
        findings = validate_release_gate("name: Release\njobs: {}\n")

        self.assertEqual(len(findings), 1)
        self.assertTrue(findings[0].startswith("parse-error:"), findings)

    def test_fails_closed_on_mixed_step_sequence_shape(self):
        malformed = workflow(REQUIRED_COMMANDS).replace("    steps:\n", "    steps:\n      bogus: true\n")
        self.assertIn("\n      bogus: true\n      - name:", malformed)

        findings = validate_release_gate(malformed)

        self.assertEqual(len(findings), 1)
        self.assertTrue(findings[0].startswith("parse-error:"), findings)


class TagReachabilityTests(unittest.TestCase):
    def test_accepts_the_real_release_workflow(self):
        self.assertEqual(validate_tag_reachability(RELEASE_WORKFLOW), [])

    def test_rejects_a_neutered_or_missing_reachability_step(self):
        step_start = RELEASE_WORKFLOW.index("      - name: Assert the tagged commit is reachable from main")
        step_end = RELEASE_WORKFLOW.index("      - uses: actions/setup-node@v7")
        step = RELEASE_WORKFLOW[step_start:step_end]
        check = 'if ! git merge-base --is-ancestor "$GITHUB_SHA" FETCH_HEAD; then'
        mutations = {
            "step deleted": RELEASE_WORKFLOW.replace(step, ""),
            "run replaced by exit 0": RELEASE_WORKFLOW.replace(step, "      - name: Assert\n        run: exit 0\n"),
            "ancestor call removed": RELEASE_WORKFLOW.replace(step, step.replace(check, "if false; then")),
            "operands swapped": RELEASE_WORKFLOW.replace(step, step.replace(check, 'if ! git merge-base --is-ancestor FETCH_HEAD "$GITHUB_SHA"; then')),
            "failure made non-fatal": RELEASE_WORKFLOW.replace(step, step.replace("exit 1", "exit 0")),
            "fetch removed": RELEASE_WORKFLOW.replace(step, step.replace("git fetch --no-tags origin main", "true")),
            "step made conditional": RELEASE_WORKFLOW.replace(step, step.replace("        run: |", "        if: always()\n        run: |")),
            "step tolerated": RELEASE_WORKFLOW.replace(step, step.replace("        run: |", "        continue-on-error: true\n        run: |")),
            "step moved after publish": RELEASE_WORKFLOW.replace(step, "") + step,
            "step after an earlier multiline publish step": RELEASE_WORKFLOW.replace(
                step,
                "      - name: Early publish\n        run: |\n          set -e\n          npm publish --provenance -w @fix-portal/ci-frontend\n"
                + step,
            ),
            **{
                f"echo line carrying {label}": RELEASE_WORKFLOW.replace(step, step.replace('released."', 'released."' + suffix))
                for label, suffix in (
                    ("semicolon", "; exit 0"),
                    ("and-and", " && exit 0"),
                    ("or-or", " || exit 0"),
                    ("pipe", " | exit 0"),
                    ("command substitution", " $(exit 0)"),
                    ("backtick", " `exit 0`"),
                )
            },
            "exit 0 before exit 1": RELEASE_WORKFLOW.replace(step, step.replace("            exit 1", "            exit 0\n            exit 1")),
        }
        for name, mutated in mutations.items():
            with self.subTest(mutation=name):
                self.assertNotEqual(mutated, RELEASE_WORKFLOW)
                findings = validate_tag_reachability(mutated)
                self.assertEqual(len(findings), 1, findings)
                self.assertRegex(findings[0], r"^(missing|conditional)-tag-reachability:")

    def test_ignores_comment_and_whitespace_edits(self):
        edited = RELEASE_WORKFLOW.replace("          # Full fetch of main", "          #   Full fetch of main, edited")
        self.assertNotEqual(edited, RELEASE_WORKFLOW)
        self.assertEqual(validate_tag_reachability(edited), [])

    def test_fails_closed_when_the_workflow_shape_cannot_be_parsed(self):
        self.assertTrue(validate_tag_reachability("name: Release\njobs: {}\n")[0].startswith("parse-error:"))


if __name__ == "__main__":
    unittest.main()
