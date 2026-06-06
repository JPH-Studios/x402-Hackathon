import { createSourceServer } from './lib/create-source-server.js';

createSourceServer({
  sourceName: 'Morningstar',
  port: 4024,
  price: '$0.02',
});
