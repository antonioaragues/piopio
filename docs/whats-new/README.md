# What's New pictures

One folder per version (`0.2.0/`), with the pictures its CHANGELOG.md highlights name:
`![](docs/whats-new/0.2.0/pictures.png)`. App captures, 2x PNG, about 1200×760, the interesting part at the top
(the page crops from the bottom). A `pictures-dark.png` beside one is used in dark mode.

The folder is bundled with the app as `whats-new/` (apps/mac/App/project.yml). ChangelogTests fails when a picture a
highlight names is missing. Without a picture, the highlight's SF Symbol is drawn on its colour.
