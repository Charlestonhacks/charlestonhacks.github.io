# Contributing to CharlestonHacks

We welcome contributions! This guide covers the workflow, automation, and conventions for this repo.

## Getting Started

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/your-feature`)
3. Make your changes
4. Commit with a clear message (`git commit -m 'Add feature X'`)
5. Push to your branch (`git push origin feature/your-feature`)
6. Open a Pull Request against `main`

## Pull Request Workflow

### Automated Code Review

When you open or update a PR, a **Claude Code Review** workflow runs automatically. It reviews your changes for:

- Code quality and best practices
- Potential bugs or issues
- Performance considerations
- Security concerns

The review posts as a comment on your PR. This requires repository secrets (`CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY`) to be configured by a maintainer.

### Deployment

This is a GitHub Pages site. Merging to `main` triggers an automatic deployment — changes go live within 1-2 minutes.

**Clubhouse versions (`?v=`).** Never edit them by hand, and never commit them one file at a time.

- **When Settings > Pages > Source is "GitHub Actions":** don't change them at all. `deploy-site.yml` stamps every Clubhouse file with the commit's version on each deploy. The values in Git stay as they are.
- **Until then** (source "Deploy from a branch"): run `node scripts/clubhouse-version.mjs` once, and include the result in the same commit as your change.

## Code Conventions

### HTML

- Use `lang="en-US"` on all public-facing pages
- Include proper meta tags: `og:title`, `og:description`, `og:image`, `og:url`, `twitter:card`
- Use absolute URLs for meta tags (og, canonical, twitter) and relative paths for in-page links
- Use semantic HTML and ARIA labels for accessibility
- Follow the navigation pattern used on the page being edited; keep links limited to active destinations

### CSS

- Use CSS custom properties defined in `:root` (see `index.html` or `styles.css`)
- Mobile-first responsive design with `768px` breakpoint
- Prefer existing utility classes over inline styles

### JavaScript

- ES6+ modules (`type="module"`)
- Follow existing naming conventions
- Add comments for complex logic
- Supabase client is shared via `/assets/js/supabaseClient.js`

## Project Structure

```
├── index.html              # Landing page (public-facing, SEO-optimized)
├── hub.html                # Entrance to the Member Portal (redirects to /clubhouse/)
├── clubhouse/              # Member Portal: the Clubhouse: the building, its rooms and the adventure
├── dashboard.html          # Innovation Engine (network visualization app)
├── community.html          # Community page with actions/channels
├── subscribe.html          # Newsletter signup
├── donations.html          # Support/donate page
├── bbs.html                # Community BBS chat
├── assets/
│   ├── css/                # Stylesheets
│   ├── js/                 # JavaScript modules
│   └── data/               # Static data (events.json, etc.)
├── .github/workflows/      # CI/CD automation
└── docs/                   # Internal documentation
```

## Key Pages

| Page | Purpose | Audience |
|------|---------|----------|
| `index.html` | Landing page, event info, conversion funnel | New visitors |
| `clubhouse/` | Member Portal: every member service, in the rooms of the Clubhouse (docs/clubhouse/MEMBER_PORTAL.md) | Members |
| `hub.html` | Entrance kept for bookmarks and sign-in returns; redirects to `/clubhouse/` | Members |
| `dashboard.html` | Innovation Engine (network viz, profiles) | Logged-in members |
| `community.html` | Get involved, channels, actions | Anyone |

## Running Locally

This is a static site — no build step required. Open any HTML file in a browser, or use a local server:

```bash
npx serve .
# or
python3 -m http.server 8000
```

Some features (Supabase auth, API calls) require the site to be served from `localhost` or the production domain.

## Questions?

- **Email:** hello@charlestonhacks.com
- **Issues:** [GitHub Issues](https://github.com/Charlestonhacks/charlestonhacks.github.io/issues)

## Homepage maintenance

See [Homepage events and deployment](docs/events-and-deployment.md) for stylesheet order, event sources and timing, validation, and deployment recovery. Publishing can take longer than the typical 1–2 minutes mentioned above; verify deployment and live content separately.

For media changes, follow the [media inventory maintenance instructions](docs/reference/MEDIA_OPTIMIZATION_2026-11.md#maintaining-the-inventory). Keep curated event associations and original-file recovery records intact.

See [PR validation](docs/pr-validation.md) for the automated event, media-inventory, and local-path checks, their local commands, and how existing legacy path failures are handled.
