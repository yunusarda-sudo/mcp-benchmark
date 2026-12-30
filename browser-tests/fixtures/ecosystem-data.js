// Stands in for the generated docs/ecosystem-data.js. Same row shape as toWebRow
// in scripts/generate-ecosystem-artifacts.mjs; the servers are made up.
window.ECOSYSTEM_SYNC = { lastSync: '2026-01-02T00:00:00.000Z', servers: 2, tools: 3, newReleases: ['io.example/widgets'] };
window.ECOSYSTEM_DATA = [
  {
    name: 'io.example/widgets', title: 'Widget Server', slug: 'io-example-widgets', grade: 'A+', tqi: 98,
    strictness: 100, density: 97, efficiency: 95, tokensPerTool: 120, category: 'Other', repository: null,
    sourceType: 'registry', registryName: 'io.example/widgets', version: '1.0.0',
    fetchedAt: '2026-01-02T00:00:00.000Z', publishedAt: '2026-01-01T00:00:00.000Z', toolsCount: 2,
    tools: [{ name: 'lookup_widget', tokens: 110, score: 99 }, { name: 'list_widgets', tokens: 130, score: 97 }],
  },
  {
    name: 'io.example/routes', title: 'Route Server', slug: 'io-example-routes', grade: 'B', tqi: 80,
    strictness: 82, density: 78, efficiency: 80, tokensPerTool: 210, category: 'Travel, Maps & Navigation', repository: null,
    sourceType: 'registry', registryName: 'io.example/routes', version: '1.0.0',
    fetchedAt: '2026-01-02T00:00:00.000Z', publishedAt: '2026-01-01T00:00:00.000Z', toolsCount: 1,
    tools: [{ name: 'plan_route', tokens: 210, score: 80 }],
  },
];
