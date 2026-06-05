# Changelog

## Unreleased

### Fixed
- Sanitize wookiee tool TUI renderer lines so multiline commands, reasons, session commands, carriage returns, and terminal control sequences cannot corrupt or duplicate rendered tool rows.
- Govern bundled wookiee tools by default even without a settings.yaml, while allowing workspace-local `./**` paths by default so normal project reads/writes do not prompt constantly.
- Load config before permission/tool session handlers so permission prompts can appear.
- Use a prefilled editor for allow-always permission patterns instead of showing the proposed pattern as an empty input placeholder.
