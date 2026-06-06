import { createSourceServer } from './lib/create-source-server.js';

createSourceServer({
  sourceName: 'Bloomberg Terminal',
  port: 4021,
  price: '$0.05',
});
