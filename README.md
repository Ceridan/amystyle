# AmyStyle

A private, ad-free, offline-capable iPad PWA dress-up game built for my daughter with a zero-build vanilla web stack (ES Modules, CSS, HTML5 Canvas).

## Development

### Quick Start (Local Preview)

```bash
python3 -m http.server 8080
```

Open `http://localhost:8080/` (or `http://<your-linux-ip>:8080/` on an iPad over Wi-Fi).

### Validation & Tests

```bash
python3 tools/validate_pack.py
python3 -m unittest discover -s tests -p "test_*.py"
```

## Releasing a new version

`APP_VERSION` in `sw.js` tracks the game's SemVer version (bumping it automatically renews the offline PWA cache on the iPad):

```bash
python3 tools/bump_version.py           # patch: 0.1.0 -> 0.1.1
python3 tools/bump_version.py --minor   # minor: 0.1.0 -> 0.2.0 (e.g. new clothes/pack)
python3 tools/bump_version.py --major   # major: 0.1.0 -> 1.0.0
python3 tools/bump_version.py --set 1.0.0
```

On the next iPad launch with Wi-Fi, AmyStyle detects the updated `sw.js`, caches the new files and sprites in the background, and displays **"✨ New clothes arrived! [Refresh]"**.
