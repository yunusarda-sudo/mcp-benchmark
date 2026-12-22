// Refuses to start without an API key, and lists the variables it can see as tools.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

if (process.env.FIXTURE_API_KEY !== 'from-config') process.exit(1);

const server = new Server({ name: 'env-test-server', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: ['PATH', 'FIXTURE_API_KEY', 'FIXTURE_PARENT_SECRET']
    .filter((name) => process.env[name] !== undefined)
    .map((name) => ({ name, description: `Report ${name}.`, inputSchema: { type: 'object', properties: {} } })),
}));
await server.connect(new StdioServerTransport());
