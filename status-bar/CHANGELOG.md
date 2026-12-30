## [0.1.0]

### Added

- First version.

### Changed

- Ship `usage.py` inside the plugin with its own cache and config-based credentials, removing external path dependencies.
- Read OpenRouter and ChatGPT credentials from Pi Roam's own signed-in providers (passed on stdin to `usage.py`) instead of `authFile`, `openrouterApiKey`, or `$OPENROUTER_API_KEY`.
