# Local Offline Fonts & Templates

Place licensed local fonts (`.shx`, `.ttf`, `.otf`, `.woff`) in `public/cad-data/fonts/` and register them in `public/cad-data/fonts.json` using the array format expected by `@mlightcad/mtext-renderer`:

```json
[
  {
    "name": ["simplex", "simplex.shx"],
    "file": "fonts/simplex.shx"
  }
]
```

Do NOT reference external CDNs or internet URLs.
