import { createSourceServer } from './lib/create-source-server.js';

createSourceServer({
  sourceName: 'Refinitiv',
  port: 4023,
  price: '$0.04',
});
