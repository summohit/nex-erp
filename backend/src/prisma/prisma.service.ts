import { encryptFields } from '../common/field-crypto';
import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';

const globalForPrisma = global as unknown as { pgPool: Pool };

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private pgPool: Pool;
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    if (!globalForPrisma.pgPool) {
      // Keep the local pool small because the database role is shared and has a
      // low server-side connection limit. Concurrent queries queue in this pool.
      globalForPrisma.pgPool = new Pool({
        connectionString: process.env.DATABASE_URL || 'postgresql://mohitsingh@localhost:5432/erp_db?host=/tmp',
        max: Number(process.env.DB_POOL_MAX ?? 2),
        min: Number(process.env.DB_POOL_MIN ?? 0),
        idleTimeoutMillis: 30000, // Drop idle connections after 30s
        connectionTimeoutMillis: 15000, // 15s timeout for acquiring a connection
        allowExitOnIdle: false, // Keep pool alive
      });

      // Log pool errors instead of crashing
      globalForPrisma.pgPool.on('error', (err) => {
        console.error('[PG Pool] Unexpected idle client error:', err.message);
      });
    }

    const adapter = new PrismaPg(globalForPrisma.pgPool);
    super({ adapter });
    this.pgPool = globalForPrisma.pgPool;
    this.encryptEmployeeWrites();
  }

  /**
   * DPDP (4 Dec 2026): every Employee write stores ID / bank numbers encrypted,
   * including writes inside interactive transactions. Reads return the stored
   * form; API responses are decrypted by MaskSensitiveInterceptor, and server
   * code that needs a plain number calls decryptFields().
   */
  private encryptEmployeeWrites() {
    const wrapDelegate = (d: any) => new Proxy(d, {
      get(t, p) {
        const v = t[p];
        if (typeof v !== 'function') return v;
        if (p === 'create' || p === 'update' || p === 'updateMany') return (args: any, ...rest: any[]) => { if (args?.data) encryptFields(args.data); return v.call(t, args, ...rest); };
        if (p === 'createMany') return (args: any, ...rest: any[]) => { const d2 = args?.data; (Array.isArray(d2) ? d2 : [d2]).forEach((x: any) => x && encryptFields(x)); return v.call(t, args, ...rest); };
        if (p === 'upsert') return (args: any, ...rest: any[]) => { if (args?.create) encryptFields(args.create); if (args?.update) encryptFields(args.update); return v.call(t, args, ...rest); };
        return v.bind(t);
      },
    });
    const wrapTx = (tx: any) => new Proxy(tx, { get(t, p) { const v = t[p]; return p === 'employee' ? wrapDelegate(v) : (typeof v === 'function' ? v.bind(t) : v); } });
    Object.defineProperty(this, 'employee', { value: wrapDelegate((this as any).employee), configurable: true });
    const origTx = (this as any).$transaction.bind(this);
    Object.defineProperty(this, '$transaction', {
      value: (arg: any, ...rest: any[]) => (typeof arg === 'function' ? origTx((tx: any) => arg(wrapTx(tx)), ...rest) : origTx(arg, ...rest)),
      configurable: true,
    });
  }

  async onModuleInit() {
    await this.$connect();
    this.logger.log(
      `PG Pool initialized (max: ${this.pgPool.options.max}, min: ${this.pgPool.options.min})`,
    );
  }

  async onModuleDestroy() {
    await this.$disconnect();
    // Close the PG pool on shutdown to prevent connection leaks during dev hot-reloads
    if (this.pgPool) {
      await this.pgPool.end();
      (global as any).pgPool = undefined;
    }
  }

  /**
   * Execute a Prisma operation with automatic retry on connection timeout.
   * Usage: await prismaService.withRetry(() => prisma.user.findMany());
   */
  async withRetry<T>(operation: () => Promise<T>, maxRetries = 2): Promise<T> {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await operation();
      } catch (error: any) {
        const isTimeout = error.message?.includes('timeout exceeded');
        if (isTimeout && attempt < maxRetries) {
          this.logger.warn(`DB timeout, retrying (attempt ${attempt + 1}/${maxRetries})...`);
          await new Promise(r => setTimeout(r, 500 * (attempt + 1))); // backoff: 500ms, 1000ms
          continue;
        }
        throw error;
      }
    }
    throw new Error('withRetry: unreachable');
  }
}
