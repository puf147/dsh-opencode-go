# Security

## Credential handling

The plugin never puts the OpenCode GO API key in the browser:

- the host reads the credential reference from the DSH credential store;
- the host calls the gateway itself;
- the browser only receives normalized quota percentages;
- error messages are redacted before they are sent back.

Do not commit `~/.dsh/.credentials.yaml`, `.env` files, or a packed tarball
containing them. The repository's `.gitignore` excludes the common cases, and
the test suite scans the shipped source for key-shaped strings.

## Reporting

Open an issue without including a real key, token, or credential file. If a
report needs a secret, rotate it first and use a placeholder.
