# Changelog

## Unreleased

### Fixed
- Sanitize wookiee tool TUI renderer lines so multiline commands, reasons, session commands, carriage returns, and terminal control sequences cannot corrupt or duplicate rendered tool rows.
- Govern bundled wookiee tools by default even without a settings.yaml, and load config before permission/tool session handlers so permission prompts can appear.
