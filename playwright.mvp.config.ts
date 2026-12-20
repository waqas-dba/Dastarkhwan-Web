import base from "./playwright.config";
export default {
  ...base,
  use: { ...base.use, baseURL: "http://127.0.0.1:5199" },
  webServer: {
    command: "npm run preview -- --host 127.0.0.1 --port 5199 --strictPort",
    url: "http://127.0.0.1:5199",
    reuseExistingServer: true,
    timeout: 60_000,
  },
};
