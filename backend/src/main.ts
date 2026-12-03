import { MaskSensitiveInterceptor } from './privacy/mask-sensitive.interceptor';
import { SignFileUrlsInterceptor } from './upload/sign-file-urls.interceptor';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { json, urlencoded } from 'express';
import { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'path';
import * as fs from 'fs';

// Manually load .env since npm install dotenv is blocked
try {
  const envPath = join(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    const envContent = fs.readFileSync(envPath, 'utf8');
    envContent.split('\n').forEach(line => {
      const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
      if (match) {
        const key = match[1];
        let value = match[2] || '';
        if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
        else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
        process.env[key] = value;
      }
    });
  }
} catch (err) {}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // A reverse proxy fronts this app in production, so without this every
  // request reports the proxy's IP and per-IP rate limiting would throttle the
  // whole company as if it were one client.
  app.set('trust proxy', 1);

  // mira.ces-pl.com is the address; nex.ces-pl.com redirects to it but its
  // /api stays live for installed mobile apps, and a tab still open on nex
  // during the switch calls mira's API cross-origin.
  //
  // The chat widget's public API is the exception: embed.js runs on other
  // sites (ces-pl.com), so any origin may call it — without cookies. Which
  // sites a widget actually answers is checked per widget (allowedDomains).
  const appOrigins = ['http://localhost:4200', 'https://mira.ces-pl.com', 'https://nex.ces-pl.com'];
  app.enableCors((req: any, cb: (err: Error | null, options?: any) => void) => {
    if ((req.url || '').includes('/public/chat-widget/')) {
      cb(null, { origin: true, credentials: false });
    } else {
      cb(null, { origin: appOrigins, credentials: true });
    }
  });
  app.use(json({ limit: '50mb' }));
  app.use(urlencoded({ extended: true, limit: '50mb' }));

  const uploadDir = join(process.cwd(), 'uploads');
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
  app.useStaticAssets(uploadDir, {
    prefix: '/uploads/',
  });

  // DPDP Part A (3 Dec 2026): ImageKit links in API responses are signed and expire.
  app.useGlobalInterceptors(new SignFileUrlsInterceptor(), new MaskSensitiveInterceptor());
  await app.listen(process.env.PORT ?? 3000, '0.0.0.0');
}
bootstrap();
