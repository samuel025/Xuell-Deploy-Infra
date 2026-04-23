import express from 'express';
import { deploymentsRouter } from './routes/deployments.js';

const app = express();
app.use(express.json());
app.use('/deployments', deploymentsRouter);

app.listen(3001, () => console.log('API running on port 3001'));