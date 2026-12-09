import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

const connectionString = process.env.DATABASE_URL ?? 'postgres://dacs:dacs@localhost:5432/dacs';

const adapter = new PrismaPg({ connectionString });

export const prisma = new PrismaClient({ adapter });
