import type {Config} from '@docusaurus/types';
import type {Options, ThemeConfig} from '@docusaurus/preset-classic';
import {themes as prismThemes} from 'prism-react-renderer';

const config: Config = {
  title: 'a2swe Documentation',
  tagline: 'Engineering specification for the anything-to-explainer production system',
  favicon: 'img/favicon.svg',
  url: 'https://swe-swarm.github.io',
  baseUrl: '/insurance_progressive/',
  organizationName: 'swe-swarm',
  projectName: 'insurance_progressive',
  trailingSlash: false,
  onBrokenLinks: 'throw',
  markdown: {
    mermaid: true,
    hooks: {
      onBrokenMarkdownLinks: 'throw',
    },
  },
  themes: ['@docusaurus/theme-mermaid'],
  presets: [
    [
      'classic',
      {
        docs: {
          path: 'content',
          routeBasePath: 'docs',
          sidebarPath: './sidebars.ts',
          editUrl: 'https://github.com/swe-swarm/insurance_progressive/edit/main/docs/',
          showLastUpdateAuthor: true,
          showLastUpdateTime: true,
        },
        blog: false,
        theme: {
          customCss: './src/css/custom.css',
        },
        sitemap: {
          changefreq: 'weekly',
          priority: 0.5,
        },
      } satisfies Options,
    ],
  ],
  themeConfig: {
    colorMode: {
      defaultMode: 'dark',
      disableSwitch: false,
      respectPrefersColorScheme: true,
    },
    navbar: {
      title: 'a2swe',
      items: [
        {type: 'docSidebar', sidebarId: 'guideSidebar', position: 'left', label: 'Guide'},
        {to: '/docs/sdk/overview', label: 'SDK', position: 'left'},
        {to: '/docs/specifications/system-contract', label: 'Specifications', position: 'left'},
        {to: '/video-library', label: 'Revision Library', position: 'left'},
        {to: '/templates', label: 'Templates', position: 'left'},
        {to: '/tagging', label: 'Tagging', position: 'left'},
        {href: 'https://github.com/swe-swarm/insurance_progressive', label: 'GitHub', position: 'right'},
      ],
    },
    footer: {
      style: 'dark',
      links: [
        {
          title: 'Documentation',
          items: [
            {label: 'Getting started', to: '/docs/getting-started/installation'},
            {label: 'Architecture', to: '/docs/architecture/system-overview'},
            {label: 'CLI reference', to: '/docs/reference/command-line'},
          ],
        },
        {
          title: 'Project',
          items: [
            {label: 'GitHub', href: 'https://github.com/swe-swarm/insurance_progressive'},
            {label: 'Issue tracker', href: 'https://github.com/swe-swarm/insurance_progressive/issues'},
          ],
        },
      ],
      copyright: `Copyright © ${new Date().getFullYear()} a2swe contributors.`,
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
      additionalLanguages: ['bash', 'powershell', 'python', 'typescript', 'json', 'markdown'],
    },
  } satisfies ThemeConfig,
};

export default config;
