# jolyeons.github.io

This is a one-page personal site that points to my public work on GitHub. It is plain HTML and CSS, published with GitHub Pages at https://jolyeons.github.io/.

## Status

The home page is finished at this scope.

Known issue: `clocks.html` runs an hour ahead in winter, because its script always uses daylight saving offsets. The home page does not link to it until that is corrected.

## Files

- `index.html` is the home page.
- `site.css` styles the home page, in light and dark.
- `clocks.html` shows three US time zone clocks. The home page does not link to it.
- `main.css` and `main.js` belong to `clocks.html`, which also loads jQuery from its CDN.
- `favicon.png` is the icon for both pages.
- `clock.png` is an image that neither page uses.
- `test/site.test.js` checks the site, and `package.json` runs those checks.
- `.github/workflows/test.yml` runs the checks on GitHub.
- `LICENSE` is the license.

## Preview

Open `index.html` in a browser. To use a local server instead, run `python3 -m http.server` in this folder and open http://localhost:8000.

## Tests

Run `npm test`. It needs Node 22 or later, and there is nothing to install. The tests read the list of files from git, so stage new files with `git add` first.

GitHub runs the same tests on every push and pull request. They do not control publishing: GitHub Pages publishes `master` even if they fail, so check the result before merging.

## Add a bio

In `index.html`, add one paragraph after the intro paragraph in the header.

## Add a project

1. In `index.html`, copy the `<article>` block and paste the copy below it.
2. Change the name, link, description and language in the copy.
3. Change the heading "Project" to "Projects".
4. Add the new link to `ALLOWED_LINKS` in `test/site.test.js`.
5. Run `npm test`.

## Stopping point

The site is done when the home page introduces me, links to the work I want seen first, and the tests pass. It does all of that now.

## Next, only if wanted

- Add a bio.
- Add a second project.
- Add a preview image for links shared on social media.
- Link `clocks.html` from the home page, once the known issue above is fixed.

## Left out on purpose

The home page has no JavaScript, web fonts, analytics, cookies or contact form. The site has no framework, build step or dependencies to install. This keeps it quick to load and easy to edit by hand.
