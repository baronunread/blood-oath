import starlight from "@astrojs/starlight"
import { defineConfig } from "astro/config"
import blood from "./src/grammar/blood.tmLanguage.json" with { type: "json" }
import { theme } from "./src/theme.ts"

export default defineConfig({
  site: "https://oath.bloodpkgs.org",
  devToolbar: { enabled: false },
  integrations: [
    starlight({
      title: "Blood Oath",
      description: "Accounts and sign-in for apps written in Blood.",
      favicon: "/favicon.svg",
      social: [
        { icon: "github", label: "GitHub", href: "https://github.com/baronunread/blood-oath" },
      ],
      editLink: { baseUrl: "https://github.com/baronunread/blood-oath/edit/main/docs/" },
      customCss: [
        "@fontsource-variable/geist",
        "@fontsource-variable/geist-mono",
        "@fontsource/pirata-one",
        "./src/styles/docs.css",
      ],
      // The site has one look, and it is dark.
      components: { ThemeProvider: "./src/components/Dark.astro", ThemeSelect: "./src/components/Nothing.astro" },
      expressiveCode: {
        themes: [theme as never],
        useStarlightUiThemeColors: true,
        useStarlightDarkModeSwitch: false,
        shiki: { langs: [{ ...blood, name: "blood" } as never] },
      },
      sidebar: [
        { label: "Start", items: [{ slug: "index", label: "What it is" }, "start", "before"] },
        {
          label: "Do one thing",
          items: ["guides/protect", "guides/pages", "guides/account", "guides/blocking", "guides/letters", "guides/email", "guides/github", "guides/postgres", "guides/proxy", "guides/testing"],
        },
        { label: "Add a feature", items: ["guides/two-factor", "guides/passkeys", "guides/organizations", "guides/api-keys", "guides/device-login"] },
        { label: "Switch", items: [{ slug: "guides/upgrading", label: "Upgrade Blood Oath" }, "guides/better-auth"] },
        { label: "Look something up", items: ["reference/errors", "reference/routes", "reference/options"] },
        { label: "Behind it", items: ["checked", "speed"] },
      ],
    }),
  ],
})
