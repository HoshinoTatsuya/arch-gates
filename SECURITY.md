# Security policy

arch-gates runs in CI and commit hooks over code that is not trusted yet (a pull request). A
vulnerability is a way for the checked code to make a gate run it, read or write outside the
project, or pass while a rule the README says it enforces is broken.

## Reporting

Please report vulnerabilities privately through GitHub: the **Security** tab of this repository,
**Report a vulnerability** (a private security advisory). Do not open a public issue or pull request
for a way to slip code past a gate or to run code through it.

A useful report says which version, which rule or ratchet, the file contents (or the smallest
project) that get through, and what the gate reported. A failing spec in the style of the
rule specs in `src/rules` is the fastest way to show it.

## What to expect

- An acknowledgement within 7 days.
- A fix, or an explanation of why the behaviour is intended, within 30 days of the acknowledgement;
  a limit the README documents is not a vulnerability unless the report shows the documentation is
  wrong.
- A release with a CHANGELOG entry that credits the reporter, unless they ask not to be named, and a
  published advisory once the fixed version is on npm.

## Supported versions

Only the latest release on npm gets fixes. The package is pre-1.0, so a fix may come in a minor
version that changes the API; such a version has a **Migration** section in the CHANGELOG.
