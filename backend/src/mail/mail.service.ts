import { Injectable, Logger } from '@nestjs/common';
import { AssetAssignedEmail, assetAssignedEmailHtml, assetAssignedEmailSubject } from './templates/asset-assigned';
import axios from 'axios';
import * as nodemailer from 'nodemailer';

@Injectable()
export class MailService {
  private transports: nodemailer.Transporter[] = [];
  private readonly fromEmail = process.env.FROM_EMAIL || process.env.SMTP_USER || 'noreply@nexerp.com';
  private readonly brevoApiKey = process.env.BREVO_API_KEY || process.env.SENDINBLUE_API_KEY;
  private readonly logger = new Logger(MailService.name);

  constructor() {
    const primaryHost = process.env.SMTP_HOST || 'smtp-relay.brevo.com';
    const primaryPort = parseInt(process.env.SMTP_PORT || '587', 10);
    const primarySecure = process.env.SMTP_SECURE === 'true';

    const transportConfigs: Array<{
      host: string;
      port: number;
      secure: boolean;
      user: string | undefined;
      pass: string | undefined;
      name: string;
    }> = [];

    transportConfigs.push({
      host: primaryHost,
      port: primaryPort,
      secure: primarySecure,
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
      name: 'primary',
    });

    const fallbackHost = process.env.SMTP_FALLBACK_HOST;
    if (fallbackHost && fallbackHost !== primaryHost) {
      transportConfigs.push({
        host: fallbackHost,
        port: parseInt(process.env.SMTP_FALLBACK_PORT || String(primaryPort), 10),
        secure: process.env.SMTP_FALLBACK_SECURE === 'true',
        user: process.env.SMTP_FALLBACK_USER || process.env.SMTP_USER,
        pass: process.env.SMTP_FALLBACK_PASS || process.env.SMTP_PASS,
        name: 'fallback',
      });
    } else if (!fallbackHost && primaryHost === 'smtp-relay.brevo.com' && primaryPort === 587 && !primarySecure) {
      transportConfigs.push({
        host: primaryHost,
        port: 465,
        secure: true,
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
        name: 'primary-secure',
      });
    }

    transportConfigs.forEach(config => {
      this.transports.push(nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        auth: {
          user: config.user,
          pass: config.pass,
        },
      }));
      this.logger.log(`Configured ${config.name} mail transport: ${config.host}:${config.port} secure=${config.secure}`);
    });

    if (this.brevoApiKey) {
      this.logger.log('Brevo API key detected; outgoing mail will use Brevo HTTP API when possible.');
    } else {
      this.logger.log('Brevo API key not configured; outgoing mail will use SMTP transports.');
    }
  }

  private isTransientError(error: any): boolean {
    const msg = `${error?.code || ''} ${error?.response || ''} ${error?.message || ''}`;
    return /EAI_AGAIN|ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|421 |450 |451 |452 |551 /.test(msg);
  }

  private errorDetail(error: any): string {
    if (error?.response) return String(error.response);
    if (error?.code) return `${error.code} - ${error?.message || ''}`;
    return error?.message || 'unknown error';
  }

  /**
   * Brand every MIRA email the same way (17 Oct 2026): sender "MIRA by CES Tech",
   * the name at the end of the subject, and a one-line footer. Emails sent in a
   * company's own name (quotations, offer letters, enquiry replies) are left as
   * they are, since those go to people outside the company.
   */
  static readonly BRAND = 'MIRA by CES Tech';
  private static readonly FOOTER = `<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 16px auto 0; padding-top: 12px; border-top: 1px solid #e2e8f0; text-align: center; color: #94a3b8; font-size: 12px;"><strong style="color: #64748b;">MIRA by CES Tech</strong> · This is an automated email.</div>`;

  private brandSubject(subject?: string): string {
    const s = (subject || '').replace(/\bMIRA\b(?! by CES Tech)/g, MailService.BRAND);
    return s.includes(MailService.BRAND) ? s : `${s} | ${MailService.BRAND}`;
  }

  private brand<T extends { from?: any; subject?: string; html?: any }>(opts: T): T {
    const from = typeof opts.from === 'string' ? opts.from : '';
    if (from && !/^"MIRA[^"]*"/.test(from)) return opts;
    return {
      ...opts,
      from: from ? from.replace(/^"MIRA[^"]*"/, `"${MailService.BRAND}"`) : opts.from,
      subject: this.brandSubject(opts.subject),
      html: typeof opts.html === 'string' ? opts.html + MailService.FOOTER : opts.html,
    };
  }

  private async sendWithRetry(mailOptions: nodemailer.SendMailOptions): Promise<nodemailer.SentMessageInfo> {
    mailOptions = this.brand(mailOptions);
    const maxAttempts = 3;
    let lastError: any;

    for (let ti = 0; ti < this.transports.length; ti++) {
      const transporter = this.transports[ti];
      const label = ti === 0
        ? `primary (${process.env.SMTP_HOST || 'smtp-relay.brevo.com'})`
        : `fallback (${process.env.SMTP_FALLBACK_HOST})`;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const info = await transporter.sendMail(mailOptions);
          this.logger.log(`Email to ${mailOptions.to} sent via ${label}. MessageId: ${info.messageId}`);
          return info;
        } catch (error: any) {
          lastError = error;
          const transient = this.isTransientError(error);
          if (transient && attempt < maxAttempts) {
            this.logger.warn(
              `Email to ${mailOptions.to} failed on ${label} (attempt ${attempt}/${maxAttempts}) [transient]: ${this.errorDetail(error)}. Retrying in ${attempt * 1500}ms...`
            );
            await new Promise(resolve => setTimeout(resolve, attempt * 1500));
          } else {
            this.logger.error(`Email to ${mailOptions.to} failed on ${label}: ${this.errorDetail(error)}`);
            break;
          }
        }
      }
    }

    throw lastError;
  }

  private async sendBrevoEmail(mailOptions: { to: string; subject: string; html: string; cc?: string[] }): Promise<any> {
    if (!this.brevoApiKey) {
      throw new Error('Brevo API key is not configured.');
    }
    mailOptions = this.brand(mailOptions);

    const url = 'https://api.brevo.com/v3/smtp/email';
    const payload = {
      sender: { email: this.fromEmail, name: MailService.BRAND },
      to: [{ email: mailOptions.to }],
      ...(mailOptions.cc?.length ? { cc: mailOptions.cc.map(email => ({ email })) } : {}),
      subject: mailOptions.subject,
      htmlContent: mailOptions.html,
    };

    const response = await axios.post(url, payload, {
      headers: {
        'api-key': this.brevoApiKey,
        'Content-Type': 'application/json',
      },
    });

    this.logger.log(`Brevo API email sent to ${mailOptions.to}. Status: ${response.status}`);
    return response.data;
  }

  async sendVerificationEmail(email: string, token: string) {
    const baseUrl = process.env.APP_URL || 'http://localhost:4200';
    const verifyLink = `${baseUrl}/auth/verify-email?token=${token}`;
    
    const htmlContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 10px;">
        <h2 style="color: #1e3a8a; text-align: center;">Welcome to MIRA! 🚀</h2>
        <p style="color: #475569; font-size: 16px;">Hello,</p>
        <p style="color: #475569; font-size: 16px;">Thank you for signing up. Please verify your email address to activate your account and get started.</p>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${verifyLink}" style="background-color: #FF5200; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 16px; display: inline-block;">Verify Email Address</a>
        </div>
        <p style="color: #475569; font-size: 14px;">Or copy and paste this link into your browser:</p>
        <p style="background-color: #f1f5f9; padding: 10px; border-radius: 4px; word-break: break-all; font-size: 14px; color: #334155;">
          <a href="${verifyLink}" style="color: #FF5200;">${verifyLink}</a>
        </p>
        <p style="color: #94a3b8; font-size: 12px; margin-top: 40px; text-align: center;">
          This link will expire in 24 hours. If you didn't request this email, you can safely ignore it.
        </p>
      </div>
    `;

    try {
      if (this.brevoApiKey) {
        this.logger.log(`Sending verification email to ${email} via Brevo HTTP API.`);
        return await this.sendBrevoEmail({
          to: email,
          subject: 'Action Required: Verify Your Email',
          html: htmlContent,
        });
      }

      this.logger.log(`Sending verification email to ${email} via SMTP transport.`);
      const info = await this.sendWithRetry({
        from: `"MIRA" <${this.fromEmail}>`,
        to: email,
        envelope: { from: this.fromEmail, to: email },
        subject: 'Action Required: Verify Your Email',
        html: htmlContent,
      });
      this.logger.log(`Verification email sent to ${email}. MessageId: ${info.messageId}`);
      return info;
    } catch (error) {
      this.logger.error(`Failed to send verification email to ${email}: ${this.errorDetail(error)}`);
      throw new Error(`Could not send verification email. (${this.errorDetail(error)})`);
    }
  }

  async sendPasswordResetOtpEmail(email: string, otp: string) {
    const baseUrl = process.env.APP_URL || 'http://localhost:4200';
    const resetLink = `${baseUrl}/auth/forgot-password`;

    const htmlContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 10px;">
        <h2 style="color: #1e3a8a; text-align: center;">Reset Your MIRA Password</h2>
        <p style="color: #475569; font-size: 16px;">Hello,</p>
        <p style="color: #475569; font-size: 16px;">We received a request to reset the password for your MIRA account (<strong style="color: #1e3a8a;">${email}</strong>).</p>
        <p style="color: #475569; font-size: 16px;">Use the verification code below to confirm your identity and set a new password:</p>
        <div style="text-align: center; margin: 30px 0;">
          <span style="background-color: #f1f5f9; color: #1e3a8a; padding: 14px 32px; border-radius: 8px; font-weight: bold; font-size: 28px; letter-spacing: 8px;">${otp}</span>
        </div>
        <p style="color: #475569; font-size: 14px;">1. Go to the <a href="${resetLink}" style="color: #FF5200;">Forgot Password page</a> (or open <span style="color: #334155;">${resetLink}</span>).</p>
        <p style="color: #475569; font-size: 14px;">2. Enter your email address and this verification code, then choose your new password.</p>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${resetLink}" style="background-color: #FF5200; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 16px; display: inline-block;">Reset Password</a>
        </div>
        <p style="color: #475569; font-size: 14px;"><strong>Already logged in?</strong> You can also reset your password from your <strong>My Profile</strong> page at any time after logging in.</p>
        <p style="color: #94a3b8; font-size: 12px; margin-top: 40px; text-align: center;">
          This code will expire in 10 minutes. If you didn't request this email, you can safely ignore it.
        </p>
      </div>
    `;

    try {
      if (this.brevoApiKey) {
        this.logger.log(`Sending password reset OTP email to ${email} via Brevo HTTP API.`);
        return await this.sendBrevoEmail({
          to: email,
          subject: 'Your MIRA Password Reset Code',
          html: htmlContent,
        });
      }

      this.logger.log(`Sending password reset OTP email to ${email} via SMTP transport.`);
      const info = await this.sendWithRetry({
        from: `"MIRA" <${this.fromEmail}>`,
        to: email,
        envelope: { from: this.fromEmail, to: email },
        subject: 'Your MIRA Password Reset Code',
        html: htmlContent,
      });
      this.logger.log(`Password reset OTP email sent to ${email}. MessageId: ${info.messageId}`);
      return info;
    } catch (error) {
      this.logger.error(`Failed to send password reset OTP email to ${email}: ${this.errorDetail(error)}`);
      throw new Error(`Could not send password reset email. (${this.errorDetail(error)})`);
    }
  }

  /** 10 Dec 2026: automatic birthday wish, from the company, sent at 9 AM IST. Returns true when sent. */
  async sendBirthdayEmail(params: { to: string; firstName: string; companyName: string; logoUrl?: string | null }): Promise<boolean> {
    const { to, firstName, companyName, logoUrl } = params;
    const art = `${(process.env.APP_URL || 'https://mira.ces-pl.com').replace(/\/$/, '')}/assets/email/birthday-header.png`;
    const esc = (v: string) => String(v || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
    const html = `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef4fd;padding:28px 12px;font-family:'Segoe UI',Roboto,Arial,sans-serif;">
 <tr><td align="center">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:22px;overflow:hidden;box-shadow:0 12px 32px rgba(37,99,235,.12);">
   <!-- Header: 3D cake artwork (hosted on our site), then the greeting -->
   <tr><td style="background:#1f55d4;padding:0;line-height:0;">
     <img src="${art}" width="600" alt="Birthday cake and gifts" style="display:block;width:100%;max-width:600px;height:auto;border:0;">
   </td></tr>
   <tr><td align="center" style="background:#1f55d4;background-image:linear-gradient(180deg,#2157d6 0%,#2563eb 100%);padding:4px 24px 30px;">
     <h1 style="margin:0;font-size:34px;line-height:1.2;font-weight:800;color:#ffffff;">Happy Birthday, <span style="color:#fcd34d;">${esc(firstName)}!</span></h1>
     <div style="width:150px;height:5px;border-radius:999px;background:#fcd34d;margin:12px auto 0;"></div>
     ${logoUrl ? `<img src="${esc(logoUrl)}" alt="${esc(companyName)}" style="max-height:30px;background:#ffffff;border-radius:8px;padding:5px 10px;margin-top:18px;">` : ''}
   </td></tr>
   <!-- Body -->
   <tr><td style="padding:34px 40px 10px;">
     <div style="font-size:22px;font-weight:800;color:#0f172a;">Dear ${esc(firstName)},</div>
     <div style="width:120px;height:4px;border-radius:999px;background:#93c5fd;margin:8px 0 22px;"></div>
     <p style="margin:0 0 16px;font-size:16px;line-height:1.65;color:#334155;">Wishing you a very happy birthday! Thank you for everything you bring to the team.</p>
     <p style="margin:0 0 24px;font-size:16px;line-height:1.65;color:#334155;">We hope the year ahead brings you good health, happiness and lots of success.</p>
     <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#dbeafe;border-radius:14px;padding:14px 22px;font-size:17px;font-weight:700;color:#1d4ed8;">🎉&nbsp; Have a wonderful day!</td></tr></table>
   </td></tr>
   <!-- Signature -->
   <tr><td style="padding:24px 40px 36px;">
     <div style="font-size:16px;color:#334155;margin-bottom:14px;">Warm wishes,</div>
     <table role="presentation" cellpadding="0" cellspacing="0"><tr>
       <td style="width:52px;height:52px;background:#dbeafe;border-radius:14px;text-align:center;font-size:24px;">👥</td>
       <td style="width:18px;"></td>
       <td style="border-left:2px solid #93c5fd;padding-left:16px;font-size:19px;font-weight:800;color:#0f172a;">Everyone at ${esc(companyName)}</td>
     </tr></table>
   </td></tr>
   <tr><td style="height:10px;background:#3b82f6;background-image:linear-gradient(90deg,#dbeafe,#93c5fd,#3b82f6);"></td></tr>
  </table>
  <div style="font-size:12px;color:#94a3b8;margin-top:16px;">Sent with love by MIRA on behalf of ${esc(companyName)}</div>
 </td></tr>
</table>`;
    const subject = `Happy Birthday, ${firstName}! 🎂`;
    try {
      if (this.brevoApiKey) {
        await this.sendBrevoEmail({ to, subject, html });
      } else {
        await this.sendWithRetry({ from: `"${companyName}" <${this.fromEmail}>`, to, envelope: { from: this.fromEmail, to }, subject, html });
      }
      this.logger.log(`Birthday email sent to ${to}`);
      return true;
    } catch (error) {
      this.logger.error(`Failed to send birthday email to ${to}: ${this.errorDetail(error)}`);
      return false;
    }
  }

  async sendWelcomeEmail(email: string) {
    const baseUrl = process.env.APP_URL || 'http://localhost:4200';
    const loginLink = `${baseUrl}/auth/login`;

    const htmlContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 10px;">
        <h2 style="color: #1e3a8a; text-align: center;">You're All Set! 🎉</h2>
        <p style="color: #475569; font-size: 16px;">Your email has been verified successfully.</p>
        <p style="color: #475569; font-size: 16px;">Welcome to MIRA. You can now log in and complete your onboarding process.</p>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${loginLink}" style="background-color: #FF5200; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 16px; display: inline-block;">Go to Login</a>
        </div>
      </div>
    `;

    try {
      if (this.brevoApiKey) {
        this.logger.log(`Sending welcome email to ${email} via Brevo HTTP API.`);
        await this.sendBrevoEmail({
          to: email,
          subject: 'Welcome to MIRA 🚀',
          html: htmlContent,
        });
        this.logger.log(`Welcome email sent to ${email}`);
        return;
      }

      this.logger.log(`Sending welcome email to ${email} via SMTP transport.`);
      await this.sendWithRetry({
        from: `"MIRA" <${this.fromEmail}>`,
        to: email,
        envelope: { from: this.fromEmail, to: email },
        subject: 'Welcome to MIRA 🚀',
        html: htmlContent,
      });
      this.logger.log(`Welcome email sent to ${email}`);
    } catch (error) {
      this.logger.error(`Failed to send welcome email to ${email}: ${this.errorDetail(error)}`);
    }
  }

  async sendCredentialsEmail(email: string, password: string) {
    const baseUrl = process.env.APP_URL || 'http://localhost:4200';
    const loginLink = `${baseUrl}/auth/login`;

    const htmlContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 10px;">
        <h2 style="color: #1e3a8a; text-align: center;">Welcome to MIRA 🚀</h2>
        <p style="color: #475569; font-size: 16px;">Your account has been created. Here are your login credentials:</p>
        <div style="background-color: #f8fafc; border-radius: 6px; padding: 16px; margin: 20px 0;">
          <p style="margin: 4px 0; color: #1e293b;"><strong>Email:</strong> ${email}</p>
          <p style="margin: 4px 0; color: #1e293b;"><strong>Password:</strong> ${password}</p>
        </div>
        <p style="color: #475569; font-size: 14px;">Please log in and change your password as soon as possible.</p>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${loginLink}" style="background-color: #FF5200; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 16px; display: inline-block;">Go to Login</a>
        </div>
      </div>
    `;

    try {
      if (this.brevoApiKey) {
        this.logger.log(`Sending credentials email to ${email} via Brevo HTTP API.`);
        await this.sendBrevoEmail({
          to: email,
          subject: 'Your MIRA Login Credentials',
          html: htmlContent,
        });
        this.logger.log(`Credentials email sent to ${email}`);
        return;
      }

      this.logger.log(`Sending credentials email to ${email} via SMTP transport.`);
      await this.sendWithRetry({
        from: `"MIRA" <${this.fromEmail}>`,
        to: email,
        envelope: { from: this.fromEmail, to: email },
        subject: 'Your MIRA Login Credentials',
        html: htmlContent,
      });
      this.logger.log(`Credentials email sent to ${email}`);
    } catch (error) {
      this.logger.error(`Failed to send credentials email to ${email}: ${this.errorDetail(error)}`);
      throw error;
    }
  }

  /**
   * The offer itself, sent to the candidate. The letter is never attached — the
   * signing page is the only place it can be read, so the document stays behind
   * the password and every view is recorded against the envelope.
   */
  /**
   * Email a quotation with the PDF attached.
   *
   * Deliberately does NOT use the Brevo HTTP path that the other methods prefer.
   * sendBrevoEmail takes only { to, subject, html } — an attachment passed to it
   * is silently dropped, and a quotation email without the quotation is worse
   * than a failure, because nobody notices. SMTP via sendWithRetry is the only
   * transport here that carries attachments.
   */
  /** Any generated HR letter, PDF attached (5 Dec 2026). SMTP only — Brevo drops attachments. */
  async sendHrLetterEmail(params: { to: string; cc?: string[]; employeeName: string; companyName: string; title: string; pdf: Buffer; fileName: string; isPdf: boolean }) {
    const { to, cc = [], employeeName, companyName, title, pdf, fileName, isPdf } = params;
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 28px; border: 1px solid #e2e8f0; border-radius: 10px;">
        <p style="color:#475569; font-size:15px; line-height:1.6;">Dear ${employeeName},</p>
        <p style="color:#475569; font-size:15px; line-height:1.6;">Please find attached your <strong>${title}</strong> from ${companyName}.</p>
        <p style="color:#475569; font-size:15px; line-height:1.6;">Regards,<br>HR, ${companyName}</p>
      </div>`;
    return this.sendWithRetry({
      from: `"${companyName}" <${this.fromEmail}>`, to, cc: cc.length ? cc : undefined,
      envelope: { from: this.fromEmail, to: [to, ...cc] },
      subject: `${title} — ${companyName}`, html,
      attachments: [{ filename: fileName, content: pdf, contentType: isPdf ? 'application/pdf' : 'text/html' }],
    });
  }

  /** Letterhead letter by email (21 Dec 2026): To/CC/BCC, own subject and message, PDF attached. SMTP only. */
  async sendLetterheadEmail(params: { to: string[]; cc?: string[]; bcc?: string[]; replyTo?: string; subject: string; html: string; companyName: string; pdf: Buffer; fileName: string; isPdf: boolean }) {
    const { to, cc = [], bcc = [], replyTo, subject, html, companyName, pdf, fileName, isPdf } = params;
    return this.sendWithRetry({
      from: `"${companyName}" <${this.fromEmail}>`, to, cc: cc.length ? cc : undefined, bcc: bcc.length ? bcc : undefined,
      replyTo: replyTo || undefined,
      envelope: { from: this.fromEmail, to: [...to, ...cc, ...bcc] },
      subject, html,
      attachments: [{ filename: fileName, content: pdf, contentType: isPdf ? 'application/pdf' : 'text/html' }],
    });
  }

  /** Personal reminder email (21 Dec 2026). */
  /** MIRA Meet invite (21 Dec 2026): calendar file attached when scheduled. SMTP only — Brevo drops attachments. */
  async sendMeetingInvite(params: { to: string; subject: string; html: string; ics: string | null }) {
    const { to, subject, html, ics } = params;
    return this.sendWithRetry({
      from: `"MIRA Meet" <${this.fromEmail}>`, to, envelope: { from: this.fromEmail, to: [to] }, subject, html,
      ...(ics ? { attachments: [{ filename: 'invite.ics', content: ics, contentType: 'text/calendar; charset=utf-8; method=REQUEST' }] } : {}),
    });
  }

  async sendReminderEmail(params: { to: string; subject: string; html: string }) {
    return this.sendWithRetry({ from: `"MIRA" <${this.fromEmail}>`, to: params.to, envelope: { from: this.fromEmail, to: params.to }, subject: params.subject, html: params.html });
  }

  /** Nightly work report (14 Dec 2026): summary in the body, full Excel attached. SMTP only — Brevo drops attachments. */
  async sendNightlyWorkReportEmail(params: { to: string[]; subject: string; html: string; xlsx: Buffer; fileName: string }) {
    const { to, subject, html, xlsx, fileName } = params;
    return this.sendWithRetry({
      from: `"MIRA" <${this.fromEmail}>`, to, envelope: { from: this.fromEmail, to },
      subject, html,
      attachments: [{ filename: fileName, content: xlsx, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }],
    });
  }

  /** Relieving / experience letter to the leaver's personal email, PDF attached (20 Nov 2026). SMTP only — Brevo drops attachments. */
  async sendExitLetterEmail(params: { to: string; employeeName: string; companyName: string; title: string; pdf: Buffer; fileName: string; isPdf: boolean }) {
    const { to, employeeName, companyName, title, pdf, fileName, isPdf } = params;
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 28px; border: 1px solid #e2e8f0; border-radius: 10px;">
        <p style="color:#475569; font-size:15px; line-height:1.6;">Dear ${employeeName},</p>
        <p style="color:#475569; font-size:15px; line-height:1.6;">Please find attached your <strong>${title}</strong> from ${companyName}.</p>
        <p style="color:#475569; font-size:15px; line-height:1.6;">We thank you for your contribution and wish you the very best for the future.</p>
        <p style="color:#475569; font-size:15px; line-height:1.6;">Regards,<br>HR, ${companyName}</p>
      </div>`;
    return this.sendWithRetry({
      from: `"${companyName}" <${this.fromEmail}>`, to, envelope: { from: this.fromEmail, to: [to] },
      subject: `${title} — ${companyName}`, html,
      attachments: [{ filename: fileName, content: pdf, contentType: isPdf ? 'application/pdf' : 'text/html' }],
    });
  }

  async sendQuotationEmail(params: {
    /** One address or several — nodemailer accepts a list and sends one message. */
    to: string | string[];
    quoteNumber: string;
    companyName: string;
    buyerName?: string;
    totalLabel: string;
    validUntil?: string;
    message?: string;
    pdf: Buffer;
    fileName: string;
  }) {
    const { to, quoteNumber, companyName, buyerName, totalLabel, validUntil, message, pdf, fileName } = params;

    const htmlContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 28px; border: 1px solid #e2e8f0; border-radius: 10px;">
        <h2 style="color:#0f172a; margin:0 0 6px;">Quotation ${quoteNumber}</h2>
        <p style="color:#64748b; font-size:14px; margin:0 0 22px;">from <strong style="color:#0f172a;">${companyName}</strong></p>

        <p style="color:#475569; font-size:15px; line-height:1.6;">Dear ${buyerName || 'Sir/Madam'},</p>
        <p style="color:#475569; font-size:15px; line-height:1.6;">
          Please find our quotation attached for your consideration.
        </p>

        ${message ? `<p style="color:#475569; font-size:15px; line-height:1.6; white-space:pre-wrap;">${message}</p>` : ''}

        <table style="width:100%; border-collapse:collapse; margin:18px 0; padding:12px; background:#f8fafc; border-radius:8px;">
          <tr>
            <td style="padding:6px 0;color:#64748b;font-size:14px;">Quotation No.</td>
            <td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;text-align:right;">${quoteNumber}</td>
          </tr>
          <tr>
            <td style="padding:6px 0;color:#64748b;font-size:14px;">Total</td>
            <td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;text-align:right;">${totalLabel}</td>
          </tr>
          ${validUntil ? `<tr>
            <td style="padding:6px 0;color:#64748b;font-size:14px;">Valid until</td>
            <td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;text-align:right;">${validUntil}</td>
          </tr>` : ''}
        </table>

        <p style="color:#94a3b8; font-size:13px; line-height:1.6;">
          If you have any questions about this quotation, simply reply to this email.
        </p>
      </div>
    `;

    try {
      this.logger.log(`Sending quotation ${quoteNumber} to ${Array.isArray(to) ? to.join(', ') : to} via SMTP (attachment required).`);
      const info = await this.sendWithRetry({
        from: `"${companyName}" <${this.fromEmail}>`,
        to,
        envelope: { from: this.fromEmail, to: Array.isArray(to) ? to : [to] },
        subject: `Quotation ${quoteNumber} from ${companyName}`,
        html: htmlContent,
        attachments: [{ filename: fileName, content: pdf, contentType: 'application/pdf' }],
      });
      return info;
    } catch (error) {
      this.logger.error(`Failed to send quotation ${quoteNumber} to ${to}: ${this.errorDetail(error)}`);
      throw new Error(`Could not send the quotation email. (${this.errorDetail(error)})`);
    }
  }

  async sendOfferLetterEmail(params: {
    email: string;
    candidateName: string;
    jobTitle: string;
    companyName: string;
    signingUrl: string;
    passwordHint: string;
    annualCtc?: string;
    joiningDate?: string;
  }) {
    const { email, candidateName, jobTitle, companyName, signingUrl, passwordHint } = params;

    const detailRow = (label: string, value?: string) => value
      ? `<tr>
           <td style="padding:6px 0;color:#64748b;font-size:14px;">${label}</td>
           <td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;text-align:right;">${value}</td>
         </tr>`
      : '';

    const htmlContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 28px; border: 1px solid #e2e8f0; border-radius: 10px;">
        <h2 style="color:#0f172a; margin:0 0 6px;">Your offer from ${companyName}</h2>
        <p style="color:#64748b; font-size:14px; margin:0 0 22px;">Position: <strong style="color:#0f172a;">${jobTitle}</strong></p>

        <p style="color:#475569; font-size:15px; line-height:1.6;">Dear ${candidateName},</p>
        <p style="color:#475569; font-size:15px; line-height:1.6;">
          We are delighted to offer you the role of <strong>${jobTitle}</strong> at <strong>${companyName}</strong>.
          Your offer letter is ready for you to review and sign electronically.
        </p>

        <table style="width:100%; border-collapse:collapse; margin:18px 0; padding:12px; background:#f8fafc; border-radius:8px;">
          ${detailRow('Annual CTC', params.annualCtc)}
          ${detailRow('Expected joining date', params.joiningDate)}
        </table>

        <div style="text-align:center; margin:28px 0;">
          <a href="${signingUrl}" style="background-color:#ff5a1f; color:#ffffff; padding:13px 28px; text-decoration:none; border-radius:6px; font-weight:bold; font-size:16px; display:inline-block;">Review &amp; Sign Your Offer</a>
        </div>

        <div style="background:#fffbeb; border:1px solid #fde68a; border-radius:8px; padding:14px; margin:20px 0;">
          <p style="margin:0 0 6px; color:#92400e; font-size:13px; font-weight:700;">To open the document</p>
          <p style="margin:0; color:#92400e; font-size:13px; line-height:1.6;">
            You will be asked for a password: ${passwordHint}
          </p>
        </div>

        <p style="color:#64748b; font-size:13px; line-height:1.6;">
          If the button does not work, paste this link into your browser:<br>
          <span style="color:#2563eb; word-break:break-all;">${signingUrl}</span>
        </p>
        <p style="color:#94a3b8; font-size:12px; line-height:1.6; margin-top:22px;">
          This link is personal to you. Please do not forward it — anyone with the link and password could sign on your behalf.
        </p>
      </div>
    `;

    const subject = `Your offer from ${companyName} — ${jobTitle}`;
    try {
      if (this.brevoApiKey) {
        await this.sendBrevoEmail({ to: email, subject, html: htmlContent });
        return { sent: true };
      }
      await this.sendWithRetry({
        from: `"${companyName}" <${this.fromEmail}>`,
        to: email,
        envelope: { from: this.fromEmail, to: email },
        subject,
        html: htmlContent,
      });
      return { sent: true };
    } catch (error) {
      this.logger.error(`Failed to send offer letter email to ${email}`, error);
      throw error;
    }
  }

  async sendOfferAcceptedEmail(email: string, candidateName: string, jobTitle: string, applicationId: number) {
    const baseUrl = process.env.APP_URL || 'http://localhost:4200';
    const link = `${baseUrl}/recruitment/candidates?applicationId=${applicationId}`;

    const htmlContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 10px;">
        <h2 style="color: #059669; text-align: center;">Offer Accepted! 🎉</h2>
        <p style="color: #475569; font-size: 16px;">Great news!</p>
        <p style="color: #475569; font-size: 16px;"><strong>${candidateName}</strong> has electronically signed and accepted the offer for the <strong>${jobTitle}</strong> position.</p>
        <p style="color: #475569; font-size: 16px;">The countersigned Certificate of Completion PDF has been generated and securely attached to their profile.</p>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${link}" style="background-color: #ff5a1f; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 16px; display: inline-block;">View Application</a>
        </div>
      </div>
    `;

    try {
      if (this.brevoApiKey) {
        await this.sendBrevoEmail({
          to: email,
          subject: `Offer Accepted: ${candidateName} (${jobTitle})`,
          html: htmlContent,
        });
        return;
      }
      await this.sendWithRetry({
        from: `"MIRA Recruitment" <${this.fromEmail}>`,
        to: email,
        envelope: { from: this.fromEmail, to: email },
        subject: `Offer Accepted: ${candidateName} (${jobTitle})`,
        html: htmlContent,
      });
    } catch (error) {
      this.logger.error(`Failed to send offer accepted email to ${email}`, error);
    }
  }

  async sendOfferDeclinedEmail(email: string, candidateName: string, jobTitle: string, applicationId: number) {
    const baseUrl = process.env.APP_URL || 'http://localhost:4200';
    const link = `${baseUrl}/recruitment/candidates?applicationId=${applicationId}`;

    const htmlContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 10px;">
        <h2 style="color: #dc2626; text-align: center;">Offer Declined</h2>
        <p style="color: #475569; font-size: 16px;">Hello,</p>
        <p style="color: #475569; font-size: 16px;"><strong>${candidateName}</strong> has declined the offer for the <strong>${jobTitle}</strong> position.</p>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${link}" style="background-color: #ff5a1f; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 16px; display: inline-block;">View Application</a>
        </div>
      </div>
    `;

    try {
      if (this.brevoApiKey) {
        await this.sendBrevoEmail({
          to: email,
          subject: `Offer Declined: ${candidateName} (${jobTitle})`,
          html: htmlContent,
        });
        return;
      }
      await this.sendWithRetry({
        from: `"MIRA Recruitment" <${this.fromEmail}>`,
        to: email,
        envelope: { from: this.fromEmail, to: email },
        subject: `Offer Declined: ${candidateName} (${jobTitle})`,
        html: htmlContent,
      });
    } catch (error) {
      this.logger.error(`Failed to send offer declined email to ${email}`, error);
    }
  }

  /**
   * A company notice, sent to everybody when one is posted.
   *
   * The body is plain text the author typed, so it is escaped rather than
   * trusted: a notice is written by a person and read by ninety, and an
   * unescaped angle bracket should not become markup in all of their inboxes.
   */
  /** `body` is notice HTML, already cleaned by cleanNoticeHtml. */
  /** A website visitor is waiting and nobody has the chat inbox open. */
  /** A short notice with one button (point 12, 29 Nov 2026: payslip review). */
  async sendActionEmail(email: string, subject: string, title: string, message: string, linkPath: string, buttonLabel: string) {
    const baseUrl = process.env.APP_URL || 'http://localhost:4200';
    const escape = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 10px;">
        <div style="text-align:center;margin-bottom:12px;"><img src="${baseUrl}/mira-small-logo.png" alt="MIRA" height="36"></div>
        <h2 style="color: #0f172a; text-align: center; font-size: 20px;">${escape(title)}</h2>
        <div style="background-color: #f8fafc; border-radius: 6px; padding: 16px; margin: 20px 0; color: #1e293b; font-size: 15px; line-height: 1.6; white-space: pre-line;">${escape(message)}</div>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${baseUrl}${linkPath}" style="background-color: #2563EB; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 16px; display: inline-block;">${escape(buttonLabel)}</a>
        </div>
      </div>`;
    try {
      if (this.brevoApiKey) { await this.sendBrevoEmail({ to: email, subject, html }); return; }
      await this.sendWithRetry({ from: `"MIRA" <${this.fromEmail}>`, envelope: { from: this.fromEmail, to: email }, to: email, subject, html });
    } catch (error) {
      this.logger.error(`Failed to send "${subject}" to ${email}`, error as any);
    }
  }

  async sendWebsiteChatAlertEmail(email: string, title: string, message: string, linkPath: string) {
    const baseUrl = process.env.APP_URL || 'http://localhost:4200';
    const escape = (t: string) =>
      t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    const htmlContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 10px;">
        <h2 style="color: #1e3a8a; text-align: center;">${escape(title)}</h2>
        ${message ? `<div style="background-color: #f8fafc; border-radius: 6px; padding: 16px; margin: 20px 0; color: #1e293b; font-size: 15px; line-height: 1.6;">${escape(message)}</div>` : ''}
        <div style="text-align: center; margin: 30px 0;">
          <a href="${baseUrl}${linkPath}" style="background-color: #3b82f6; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 16px; display: inline-block;">Open the chat</a>
        </div>
        <p style="color: #94a3b8; font-size: 12px; text-align: center;">Sent because nobody had the Website Chat inbox open. You get at most one email per chat every 15 minutes.</p>
      </div>
    `;

    try {
      if (this.brevoApiKey) {
        await this.sendBrevoEmail({ to: email, subject: `Website chat: ${title}`, html: htmlContent });
        return;
      }
      await this.sendWithRetry({
        from: `"MIRA" <${this.fromEmail}>`,
        envelope: { from: this.fromEmail, to: email },
        to: email,
        subject: `Website chat: ${title}`,
        html: htmlContent,
      });
    } catch (error) {
      this.logger.error(`Failed to send website chat alert to ${email}`, error as any);
    }
  }

  /**
   * "Your MIRA login email has been changed" — sent to the new and the old
   * address (16 Nov 2026). 19 Nov: same look as the onboarding email (dark
   * header, details card, button, next steps), with the login link as text too.
   */
  async sendLoginEmailChanged(to: string, name: string, newEmail: string, oldEmail: string, companyName?: string) {
    const baseUrl = (process.env.APP_URL || 'http://localhost:4200').replace(/\/+$/, '');
    const loginLink = `${baseUrl}/auth/login`;
    const loginLabel = loginLink.replace(/^https?:\/\//, '');
    const logoUrl = `${baseUrl}/mira-small-logo.png`;
    const company = this.escapeHtml(companyName || 'your company');
    const firstName = this.escapeHtml((name || '').trim().split(/\s+/)[0] || 'there');
    const nEmail = this.escapeHtml(newEmail);
    const oEmail = this.escapeHtml(oldEmail);
    const toOld = to.toLowerCase() === oldEmail.toLowerCase();
    const font = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
    const step = (n: number, title: string, text: string, last = false) => `
                <tr><td style="padding-bottom:${last ? 6 : 14}px;">
                  <table role="presentation" cellpadding="0" cellspacing="0"><tr>
                    <td valign="top" width="28" style="width:28px;padding:0;">
                      <div style="width:28px;height:28px;background:#eef3ff;border-radius:50%;text-align:center;font-family:${font};font-size:13px;font-weight:700;color:#2f5bea;line-height:28px;">${n}</div>
                    </td>
                    <td style="padding-left:14px;font-family:${font};font-size:15px;line-height:22px;color:#3d4863;"><strong style="color:#0f1e3d;">${title}</strong> ${text}</td>
                  </tr></table>
                </td></tr>`;
    const html = `<!DOCTYPE html>
<html lang="en"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">
  <title>Your MIRA login email has been changed</title>
  <style>
    body { margin:0; padding:0; width:100% !important; background:#eef2f8; }
    table { border-collapse:collapse; }
    img { border:0; display:block; }
    a { color:#2f5bea; }
    @media only screen and (max-width:620px) {
      .container { width:100% !important; }
      .px { padding-left:20px !important; padding-right:20px !important; }
      .h1 { font-size:24px !important; line-height:30px !important; }
      .btn a { display:block !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:#eef2f8;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#eef2f8;font-size:1px;line-height:1px;">From now on, sign in to MIRA with ${nEmail}. Your password stays the same.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f8;"><tr><td align="center" style="padding:32px 12px;">
    <table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;">

      <tr><td class="px" style="background:#0f1e3d;border-radius:16px 16px 0 0;padding:28px 40px 56px 40px;">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td style="background:#ffffff;border-radius:10px;width:40px;height:40px;text-align:center;vertical-align:middle;">
            <img src="${logoUrl}" width="28" height="23" alt="M" style="display:inline-block;width:28px;height:23px;margin:8px auto;font-family:${font};font-size:20px;font-weight:700;line-height:23px;color:#2f5bea;text-align:center;">
          </td>
          <td style="padding-left:12px;font-family:${font};font-size:18px;font-weight:700;color:#ffffff;letter-spacing:0.3px;">MIRA</td>
          <td style="padding-left:12px;font-family:${font};font-size:13px;color:#9fb0d3;">by ${company}</td>
        </tr></table>
        <h1 class="h1" style="margin:28px 0 0 0;font-family:${font};font-size:30px;line-height:38px;font-weight:700;color:#ffffff;">Your login email has changed, ${firstName}.</h1>
        <p style="margin:10px 0 0 0;font-family:${font};font-size:16px;line-height:24px;color:#c4d0ea;">${toOld ? 'This address no longer signs in to MIRA.' : 'Use this email to sign in to MIRA from now on.'}</p>
      </td></tr>

      <tr><td class="px" style="background:#ffffff;padding:0 40px 8px 40px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:-32px;background:#ffffff;border:1px solid #dfe5f0;border-radius:12px;box-shadow:0 6px 20px rgba(15,30,61,0.08);">
          <tr><td style="padding:22px 24px 6px 24px;font-family:${font};font-size:15px;font-weight:700;color:#0f1e3d;">Your sign-in details</td></tr>
          <tr><td style="padding:8px 24px 0 24px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
              <tr>
                <td style="padding:12px 0;border-bottom:1px solid #edf0f6;font-family:${font};font-size:14px;color:#64708a;width:38%;">New login email</td>
                <td style="padding:12px 0;border-bottom:1px solid #edf0f6;"><span style="display:inline-block;background:#eef3ff;border:1px dashed #9db4f5;border-radius:8px;padding:7px 12px;font-family:${font};font-size:15px;font-weight:700;color:#1f3fb5;word-break:break-all;">${nEmail}</span></td>
              </tr>
              <tr>
                <td style="padding:12px 0;border-bottom:1px solid #edf0f6;font-family:${font};font-size:14px;color:#64708a;">Previous email</td>
                <td style="padding:12px 0;border-bottom:1px solid #edf0f6;font-family:${font};font-size:15px;color:#7a869e;text-decoration:line-through;word-break:break-all;">${oEmail}</td>
              </tr>
              <tr>
                <td style="padding:14px 0;font-family:${font};font-size:14px;color:#64708a;">Password</td>
                <td style="padding:14px 0;font-family:${font};font-size:15px;font-weight:600;color:#0f1e3d;">Unchanged — use your current password</td>
              </tr>
            </table>
          </td></tr>
        </table>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr><td align="center" class="btn" style="padding:30px 0 6px 0;">
            <!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="${loginLink}" style="height:52px;v-text-anchor:middle;width:240px;" arcsize="20%" stroke="f" fillcolor="#2f5bea"><w:anchorlock/><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:16px;font-weight:bold;">Sign in to MIRA</center></v:roundrect><![endif]-->
            <!--[if !mso]><!-- --><a href="${loginLink}" style="display:inline-block;background:#2f5bea;color:#ffffff;text-decoration:none;font-family:${font};font-size:16px;font-weight:700;line-height:20px;padding:16px 36px;border-radius:10px;">Sign in to MIRA</a><!--<![endif]-->
          </td></tr>
          <tr><td align="center" style="padding:10px 0 0 0;font-family:${font};font-size:13px;line-height:20px;color:#7a869e;">Button not working? Open <a href="${loginLink}" style="color:#2f5bea;">${loginLabel}</a> in your browser.</td></tr>
        </table>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:32px;">
          <tr><td style="font-family:${font};font-size:16px;font-weight:700;color:#0f1e3d;padding-bottom:14px;">What to do now</td></tr>
          ${step(1, 'Sign in with your new email.', `Use <strong>${nEmail}</strong> and your current password.`)}
          ${step(2, 'Update saved logins.', 'If your browser or phone saved the old email, update it so sign-in works first time.')}
          ${step(3, 'Mobile app too.', 'If you use the MIRA app, sign out and sign in again with the new email.', true)}
        </table>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:28px 0 32px 0;background:#fff7e6;border-left:4px solid #f0a92e;border-radius:8px;">
          <tr><td style="padding:14px 18px;font-family:${font};font-size:14px;line-height:21px;color:#6b4a0a;"><strong>Didn't expect this?</strong> Contact your HR team straight away. Your attendance, leave, payslips and documents are all unchanged.</td></tr>
        </table>
      </td></tr>

      <tr><td class="px" style="background:#f7f9fc;border-top:1px solid #e3e8f1;border-radius:0 0 16px 16px;padding:22px 40px;font-family:${font};font-size:13px;line-height:20px;color:#7a869e;">
        Need help signing in? Reply to this email or contact your HR team.<br>Sent by MIRA on behalf of ${company}.
      </td></tr>

    </table>
  </td></tr></table>
</body></html>`;
    const subject = 'Your MIRA login email has been changed';
    if (this.brevoApiKey) { await this.sendBrevoEmail({ to, subject, html }); return; }
    await this.sendWithRetry({ from: `"MIRA" <${this.fromEmail}>`, envelope: { from: this.fromEmail, to }, to, subject, html });
  }

  /** Shared MIRA email shell (dark header, white card, footer) — 19 Nov 2026. */
  private miraShell(o: { title: string; preheader: string; heading: string; sub: string; body: string; companyName?: string }) {
    const baseUrl = (process.env.APP_URL || 'http://localhost:4200').replace(/\/+$/, '');
    const logoUrl = `${baseUrl}/mira-small-logo.png`;
    const company = this.escapeHtml(o.companyName || 'your company');
    const font = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${this.escapeHtml(o.title)}</title>
<style>body{margin:0;padding:0;background:#eef2f8}table{border-collapse:collapse}img{border:0;display:block}a{color:#2f5bea}
@media only screen and (max-width:620px){.container{width:100%!important}.px{padding-left:20px!important;padding-right:20px!important}.h1{font-size:24px!important;line-height:30px!important}}</style></head>
<body style="margin:0;padding:0;background:#eef2f8;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;">${this.escapeHtml(o.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f8;"><tr><td align="center" style="padding:32px 12px;">
<table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;">
<tr><td class="px" style="background:#0f1e3d;border-radius:16px 16px 0 0;padding:28px 40px 40px 40px;">
  <table role="presentation" cellpadding="0" cellspacing="0"><tr>
    <td style="background:#ffffff;border-radius:10px;width:40px;height:40px;text-align:center;vertical-align:middle;"><img src="${logoUrl}" width="28" height="23" alt="M" style="display:inline-block;width:28px;height:23px;margin:8px auto;"></td>
    <td style="padding-left:12px;font-family:${font};font-size:18px;font-weight:700;color:#ffffff;">MIRA</td>
    <td style="padding-left:12px;font-family:${font};font-size:13px;color:#9fb0d3;">by ${company}</td>
  </tr></table>
  <h1 class="h1" style="margin:28px 0 0 0;font-family:${font};font-size:30px;line-height:38px;font-weight:700;color:#ffffff;">${o.heading}</h1>
  <p style="margin:10px 0 0 0;font-family:${font};font-size:16px;line-height:24px;color:#c4d0ea;">${o.sub}</p>
</td></tr>
<tr><td class="px" style="background:#ffffff;padding:32px 40px;font-family:${font};font-size:15px;line-height:23px;color:#3d4863;">${o.body}</td></tr>
<tr><td class="px" style="background:#f7f9fc;border-top:1px solid #e3e8f1;border-radius:0 0 16px 16px;padding:22px 40px;font-family:${font};font-size:13px;line-height:20px;color:#7a869e;">Sent by MIRA on behalf of ${company}.</td></tr>
</table></td></tr></table></body></html>`;
  }

  private async sendMira(to: string, subject: string, html: string) {
    if (this.brevoApiKey) { await this.sendBrevoEmail({ to, subject, html }); return; }
    await this.sendWithRetry({ from: `"MIRA" <${this.fromEmail}>`, envelope: { from: this.fromEmail, to }, to, subject, html });
  }

  /** Welcome email to a new joiner (#16a, 19 Nov 2026). Password is never touched. */
  async sendJoinerWelcomeEmail(to: string, name: string, loginEmail: string, companyName?: string) {
    const baseUrl = (process.env.APP_URL || 'http://localhost:4200').replace(/\/+$/, '');
    const link = `${baseUrl}/auth/login`;
    const font = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
    const first = this.escapeHtml((name || '').trim().split(/\s+/)[0] || 'there');
    const co = this.escapeHtml(companyName || 'the team');
    const step = (n: number, t: string, d: string) => `<tr><td style="padding-bottom:14px;"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td valign="top" width="28"><div style="width:28px;height:28px;background:#eef3ff;border-radius:50%;text-align:center;font-family:${font};font-size:13px;font-weight:700;color:#2f5bea;line-height:28px;">${n}</div></td>
      <td style="padding-left:14px;font-family:${font};font-size:15px;line-height:22px;color:#3d4863;"><strong style="color:#0f1e3d;">${t}</strong> ${d}</td></tr></table></td></tr>`;
    const body = `
      <p style="margin:0 0 18px 0;">We're glad to have you with us. MIRA is where you'll mark attendance, apply for leave, see your payslips and keep your documents.</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #dfe5f0;border-radius:12px;"><tr><td style="padding:16px 20px;">
        <div style="font-size:13px;color:#64708a;">Your login email</div>
        <div style="margin-top:6px;display:inline-block;background:#eef3ff;border:1px dashed #9db4f5;border-radius:8px;padding:7px 12px;font-weight:700;color:#1f3fb5;">${this.escapeHtml(loginEmail)}</div>
        <div style="margin-top:10px;font-size:13px;color:#64708a;">Use the password you were given. Forgot it? Use "Forgot password" on the login page.</div>
      </td></tr></table>
      <div style="text-align:center;padding:28px 0 6px 0;"><a href="${link}" style="display:inline-block;background:#2f5bea;color:#ffffff;text-decoration:none;font-weight:700;padding:15px 34px;border-radius:10px;">Sign in to MIRA</a></div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:26px;">
        <tr><td style="font-size:16px;font-weight:700;color:#0f1e3d;padding-bottom:14px;">Your first steps</td></tr>
        ${step(1, 'Complete your profile.', 'Add your personal, bank and emergency contact details.')}
        ${step(2, 'Upload your documents.', 'ID proof, education and previous employment documents.')}
        ${step(3, 'Install the MIRA app.', 'Clock in and out from your phone.')}
        ${step(4, 'Clock in every working day.', 'Your attendance and leave are tracked in MIRA.')}
      </table>`;
    await this.sendMira(to, `Welcome to ${companyName || 'the team'}, ${(name || '').split(' ')[0]}!`,
      this.miraShell({ title: 'Welcome to MIRA', preheader: `Welcome aboard! Sign in to MIRA with ${loginEmail}.`, heading: `Welcome to ${co}, ${first}!`, sub: 'Here is everything you need to get started.', body, companyName }));
  }

  /** "Please welcome…" intro email (#16b, 19 Nov 2026). */
  async sendIntroEmail(to: string, subject: string, message: string, card: { name: string; designation?: string; department?: string; manager?: string; joined?: string; location?: string; photo?: string }, companyName?: string) {
    const esc = (t?: string) => this.escapeHtml(t || '');
    const msg = esc(message).replace(/\n/g, '<br>');
    const row = (k: string, v?: string) => v ? `<tr><td style="padding:6px 0;color:#64708a;font-size:13px;width:40%;">${k}</td><td style="padding:6px 0;color:#0f1e3d;font-size:14px;font-weight:600;">${esc(v)}</td></tr>` : '';
    const initials = esc(card.name.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase());
    const photo = card.photo && /^https?:\/\//.test(card.photo)
      ? `<img src="${esc(card.photo)}" width="72" height="72" alt="" style="width:72px;height:72px;border-radius:50%;object-fit:cover;">`
      : `<div style="width:72px;height:72px;border-radius:50%;background:#2f5bea;color:#fff;font-size:26px;font-weight:700;line-height:72px;text-align:center;">${initials}</div>`;
    const body = `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #dfe5f0;border-radius:12px;"><tr>
        <td width="96" valign="top" style="padding:20px 0 20px 20px;">${photo}</td>
        <td style="padding:20px;"><div style="font-size:18px;font-weight:700;color:#0f1e3d;">${esc(card.name)}</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px;">
            ${row('Designation', card.designation)}${row('Department', card.department)}${row('Reports to', card.manager)}${row('Joined', card.joined)}${row('Location', card.location)}
          </table></td></tr></table>
      <p style="margin:24px 0 0 0;">${msg}</p>`;
    await this.sendMira(to, subject, this.miraShell({ title: subject, preheader: `Please welcome ${card.name}`, heading: `Please welcome ${esc(card.name)}`, sub: [card.designation, card.department].filter(Boolean).map(esc).join(' · ') || 'Our newest team member', body, companyName }));
  }

  async sendNoticeEmail(email: string, title: string, body: string, attachmentCount = 0) {
    const baseUrl = process.env.APP_URL || 'http://localhost:4200';
    const escape = (t: string) =>
      t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    const htmlContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 10px;">
        <h2 style="color: #1e3a8a; text-align: center;">${escape(title)}</h2>
        <div style="background-color: #f8fafc; border-radius: 6px; padding: 16px; margin: 20px 0; color: #1e293b; font-size: 15px; line-height: 1.6;">${body}</div>
        ${attachmentCount > 0 ? `<p style="color: #475569; font-size: 14px;">${attachmentCount} file${attachmentCount === 1 ? '' : 's'} attached &mdash; open the notice board to download ${attachmentCount === 1 ? 'it' : 'them'}.</p>` : ''}
        <div style="text-align: center; margin: 30px 0;">
          <a href="${baseUrl}/dashboard" style="background-color: #3b82f6; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 16px; display: inline-block;">Open the dashboard</a>
        </div>
        <p style="color: #94a3b8; font-size: 12px; text-align: center;">You are receiving this because it was posted to your company's notice board.</p>
      </div>
    `;

    try {
      if (this.brevoApiKey) {
        await this.sendBrevoEmail({ to: email, subject: `Notice: ${title}`, html: htmlContent });
        return;
      }
      await this.sendWithRetry({
        from: `"MIRA" <${this.fromEmail}>`,
        envelope: { from: this.fromEmail, to: email },
        to: email,
        subject: `Notice: ${title}`,
        html: htmlContent,
      });
    } catch (error) {
      this.logger.error(`Failed to send notice email to ${email}`, error as any);
      throw error;
    }
  }

  /** A new ticket, or one reassigned, for the person now expected to work it. */
  async sendTicketAssignedEmail(
    email: string, ticketNumber: string, ticketTitle: string,
    extra: { ticketId?: number; priority?: string | null; reporterName?: string | null; assignedBy?: string | null } = {},
  ) {
    await this.sendTicketEmail(email, {
      kind: 'ASSIGNED',
      ticketId: extra.ticketId, ticketNumber, ticketTitle,
      priority: extra.priority, reporterName: extra.reporterName, actorName: extra.assignedBy,
    });
  }

  /**
   * Every ticket email, in one layout: what happened, the ticket, any note
   * from whoever acted, what the reader should do next, and a button that
   * opens the ticket itself rather than the list.
   *
   * RESOLVED is the one that matters most: the reporter has to verify the fix
   * and close the ticket, or it sits resolved-but-open indefinitely.
   */
  async sendTicketEmail(
    email: string,
    t: {
      kind: 'ASSIGNED' | 'RESOLVED' | 'REJECTED' | 'CLOSED' | 'REOPENED' | 'COMMENT';
      ticketId?: number;
      ticketNumber: string;
      ticketTitle: string;
      priority?: string | null;
      reporterName?: string | null;
      actorName?: string | null;
      /** Plain text: the resolution or rejection reason. */
      note?: string | null;
      recipientName?: string | null;
    },
  ) {
    const baseUrl = process.env.APP_URL || 'http://localhost:4200';
    const link = `${baseUrl}/crm/tickets${t.ticketId ? `?ticket=${t.ticketId}` : ''}`;
    const e = (v?: string | null) => this.escapeHtml(v ?? '');
    const by = t.actorName ? ` by ${e(t.actorName)}` : '';

    const copy = {
      ASSIGNED: {
        accent: '#2563eb', badge: 'Assigned to you',
        heading: 'A ticket has been assigned to you',
        intro: `Ticket <strong>${e(t.ticketNumber)}</strong> has been assigned to you${by}. Please review the details and start work on it.`,
        steps: [] as string[],
        button: 'Open Ticket',
        subject: `[${t.ticketNumber}] Assigned to you: ${t.ticketTitle}`,
      },
      RESOLVED: {
        accent: '#059669', badge: 'Resolved – awaiting your confirmation',
        heading: 'Your ticket has been resolved',
        intro: `Ticket <strong>${e(t.ticketNumber)}</strong> has been marked <strong>Resolved</strong>${by}. Please verify the fix and close the ticket.`,
        steps: [
          'Open the ticket using the button below.',
          'Check that the issue is fixed on your side.',
          'If it is, click <strong>Verify &amp; Close Ticket</strong> at the top of the ticket.',
          'If the issue is still there, reply in the ticket discussion so the team can pick it up again.',
        ],
        button: 'Review &amp; Close Ticket',
        subject: `[${t.ticketNumber}] Resolved – please verify and close: ${t.ticketTitle}`,
      },
      REJECTED: {
        accent: '#dc2626', badge: 'Rejected',
        heading: 'Your ticket was not accepted',
        intro: `Ticket <strong>${e(t.ticketNumber)}</strong> has been <strong>rejected</strong>${by}. The reason is below.`,
        steps: ['If you think this was a mistake, reply in the ticket discussion or raise a new ticket with more detail.'],
        button: 'View Ticket',
        subject: `[${t.ticketNumber}] Rejected: ${t.ticketTitle}`,
      },
      CLOSED: {
        accent: '#475569', badge: 'Closed',
        heading: 'Ticket closed',
        intro: `Ticket <strong>${e(t.ticketNumber)}</strong> has been <strong>closed</strong>${by}. No further action is needed.`,
        steps: [],
        button: 'View Ticket',
        subject: `[${t.ticketNumber}] Closed: ${t.ticketTitle}`,
      },
      COMMENT: {
        accent: '#2563eb', badge: 'New reply',
        heading: 'New reply on your ticket',
        intro: `There is a new reply on ticket <strong>${e(t.ticketNumber)}</strong>${by}. You can answer it in the ticket discussion.`,
        steps: [],
        button: 'Open Ticket',
        subject: `[${t.ticketNumber}] New reply: ${t.ticketTitle}`,
      },
      REOPENED: {
        accent: '#d97706', badge: 'Reopened',
        heading: 'Ticket reopened',
        intro: `Ticket <strong>${e(t.ticketNumber)}</strong> has been <strong>reopened</strong>${by} and needs attention again.`,
        steps: [],
        button: 'Open Ticket',
        subject: `[${t.ticketNumber}] Reopened: ${t.ticketTitle}`,
      },
    }[t.kind];

    const row = (label: string, value?: string | null) => value
      ? `<tr><td style="padding: 6px 0; color: #64748b; font-size: 13px; width: 110px; vertical-align: top;">${label}</td><td style="padding: 6px 0; color: #0f172a; font-size: 14px; font-weight: 600;">${e(value)}</td></tr>`
      : '';
    const priority = t.priority ? t.priority.charAt(0) + t.priority.slice(1).toLowerCase() : null;

    const html = `
      <div style="background: #f1f5f9; padding: 24px 12px; font-family: Arial, Helvetica, sans-serif;">
        <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e2e8f0;">
          <div style="height: 4px; background: ${copy.accent};"></div>
          <div style="padding: 28px 28px 8px;">
            <span style="display: inline-block; padding: 4px 10px; border-radius: 999px; background: ${copy.accent}1a; color: ${copy.accent}; font-size: 12px; font-weight: 700; letter-spacing: .02em;">${copy.badge}</span>
            <h2 style="margin: 14px 0 8px; color: #0f172a; font-size: 20px;">${copy.heading}</h2>
            <p style="margin: 0 0 6px; color: #334155; font-size: 15px; line-height: 1.6;">${t.recipientName ? `Hello ${e(t.recipientName)},<br>` : 'Hello,<br>'}${copy.intro}</p>
          </div>
          <div style="padding: 8px 28px;">
            <table style="width: 100%; border-collapse: collapse; border-top: 1px solid #e2e8f0; border-bottom: 1px solid #e2e8f0;">
              ${row('Ticket', t.ticketNumber)}
              ${row('Title', t.ticketTitle)}
              ${row('Priority', priority)}
              ${row('Raised by', t.reporterName)}
            </table>
          </div>
          ${t.note ? `
          <div style="padding: 12px 28px 0;">
            <div style="border-left: 3px solid ${copy.accent}; background: #f8fafc; padding: 12px 14px; border-radius: 6px;">
              <div style="font-size: 12px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: .04em; margin-bottom: 4px;">${t.kind === 'REJECTED' ? 'Reason' : t.kind === 'COMMENT' ? 'Message' : 'Resolution notes'}</div>
              <div style="color: #1e293b; font-size: 14px; line-height: 1.6; white-space: pre-wrap;">${e(t.note)}</div>
            </div>
          </div>` : ''}
          ${copy.steps.length ? `
          <div style="padding: 16px 28px 0;">
            <div style="font-size: 14px; font-weight: 700; color: #0f172a; margin-bottom: 6px;">What to do next</div>
            <ol style="margin: 0; padding-left: 20px; color: #334155; font-size: 14px; line-height: 1.7;">
              ${copy.steps.map((x) => `<li>${x}</li>`).join('')}
            </ol>
          </div>` : ''}
          <div style="padding: 24px 28px; text-align: center;">
            <a href="${link}" style="display: inline-block; background: ${copy.accent}; color: #ffffff; padding: 12px 26px; border-radius: 8px; text-decoration: none; font-weight: 700; font-size: 15px;">${copy.button}</a>
          </div>
          <div style="padding: 14px 28px; background: #f8fafc; border-top: 1px solid #e2e8f0; color: #94a3b8; font-size: 12px; text-align: center;">
            This is an automated message from the MIRA Helpdesk. Please reply inside the ticket rather than to this email.
          </div>
        </div>
      </div>
    `;

    try {
      if (this.brevoApiKey) {
        await this.sendBrevoEmail({ to: email, subject: copy.subject, html });
        return;
      }
      await this.sendWithRetry({
        from: `"MIRA Helpdesk" <${this.fromEmail}>`,
        to: email,
        envelope: { from: this.fromEmail, to: email },
        subject: copy.subject,
        html,
      });
    } catch (error) {
      this.logger.error(`Failed to send ticket ${t.kind} email to ${email}: ${this.errorDetail(error)}`);
    }
  }

  /**
   * Confirms to a public lead-form submitter that their enquiry arrived.
   * Goes to an address typed by an anonymous visitor, so every value is escaped
   * before it reaches the HTML, and failures are swallowed — the enquiry is
   * already saved and must not be lost to a mail outage.
   */
  async sendLeadEnquiryAcknowledgementEmail(params: {
    email: string;
    name?: string | null;
    companyName: string;
    formName?: string | null;
    message?: string | null;
    supportEmail?: string | null;
  }) {
    const { email } = params;
    const company = this.escapeHtml(params.companyName) || 'our team';
    const greetingName = this.escapeHtml((params.name || '').trim().split(/\s+/)[0]);
    const greeting = greetingName ? `Hi ${greetingName},` : 'Hello,';
    const subject = `We've received your enquiry — ${params.companyName}`;

    const messageBlock = params.message
      ? `
        <tr>
          <td style="padding: 0 32px 4px;">
            <p style="margin: 0 0 8px; font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #94a3b8;">Your message</p>
            <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-left: 3px solid #f97316; border-radius: 8px; padding: 14px 16px; font-size: 14px; line-height: 1.6; color: #475569; white-space: pre-wrap;">${this.escapeHtml(params.message)}</div>
          </td>
        </tr>`
      : '';

    const contactLine = params.supportEmail
      ? `You can reply directly to this email or reach us at <a href="mailto:${this.escapeHtml(params.supportEmail)}" style="color: #f97316; text-decoration: none; font-weight: 600;">${this.escapeHtml(params.supportEmail)}</a>.`
      : 'You can simply reply to this email if you have anything to add.';

    const htmlContent = `
<div style="background-color: #f1f5f9; padding: 32px 16px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif;">
  <table role="presentation" cellpadding="0" cellspacing="0" style="max-width: 600px; margin: 0 auto; width: 100%; background-color: #ffffff; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);">
    <tr>
      <td style="height: 4px; background-color: #f97316; font-size: 0; line-height: 0;">&nbsp;</td>
    </tr>
    <tr>
      <td style="padding: 36px 32px 8px; text-align: center;">
        <h1 style="margin: 0; font-size: 22px; font-weight: 800; color: #0f172a; letter-spacing: -0.3px;">Thank you for reaching out</h1>
        <p style="margin: 10px 0 0; font-size: 15px; line-height: 1.6; color: #64748b;">We have received your enquiry and it is now with our team.</p>
      </td>
    </tr>
    <tr>
      <td style="padding: 24px 32px 0;">
        <p style="margin: 0 0 14px; font-size: 15px; color: #334155;">${greeting}</p>
        <p style="margin: 0 0 18px; font-size: 15px; line-height: 1.65; color: #475569;">
          Thank you for getting in touch with <strong style="color: #0f172a;">${company}</strong>. Your request has been logged and a member of our team will review the details and get back to you shortly, typically within one business day.
        </p>
      </td>
    </tr>
    ${messageBlock}
    <tr>
      <td style="padding: 22px 32px 0;">
        <p style="margin: 0; font-size: 15px; line-height: 1.65; color: #475569;">
          There is nothing further you need to do right now. ${contactLine}
        </p>
      </td>
    </tr>
    <tr>
      <td style="padding: 26px 32px 32px;">
        <p style="margin: 0; font-size: 15px; line-height: 1.6; color: #475569;">
          Kind regards,<br />
          <strong style="color: #0f172a;">The ${company} Team</strong>
        </p>
      </td>
    </tr>
    <tr>
      <td style="padding: 18px 32px 24px; background-color: #f8fafc; border-top: 1px solid #e2e8f0;">
        <p style="margin: 0; font-size: 12px; line-height: 1.6; color: #94a3b8; text-align: center;">
          This is an automated confirmation of an enquiry submitted to ${company}.<br />
          If you did not submit this request, you can safely ignore this message.
        </p>
      </td>
    </tr>
  </table>
</div>`;

    try {
      if (this.brevoApiKey) {
        this.logger.log(`Sending lead enquiry acknowledgement to ${email} via Brevo HTTP API.`);
        await this.sendBrevoEmail({ to: email, subject, html: htmlContent });
        return;
      }
      this.logger.log(`Sending lead enquiry acknowledgement to ${email} via SMTP transport.`);
      await this.sendWithRetry({
        from: `"${params.companyName}" <${this.fromEmail}>`,
        to: email,
        envelope: { from: this.fromEmail, to: email },
        replyTo: params.supportEmail || undefined,
        subject,
        html: htmlContent,
      });
    } catch (error) {
      // Never rethrow: the enquiry is already stored and the visitor has been
      // shown a success screen.
      this.logger.error(`Failed to send lead enquiry acknowledgement to ${email}: ${this.errorDetail(error)}`);
    }
  }

  /** Submitter-supplied values land inside an HTML email, so escape them. */
  /**
   * Start of self-service onboarding (13 Nov 2026): login email, temporary
   * password and employee ID. On first login the person sets their own
   * password and fills in their profile for HR to review.
   */
  async sendOnboardingCredentialsEmail(params: { email: string; name: string; employeeCode: string; tempPassword: string; companyName?: string }) {
    const baseUrl = (process.env.APP_URL || 'http://localhost:4200').replace(/\/+$/, '');
    const loginLink = `${baseUrl}/auth/login`;
    const loginLabel = loginLink.replace(/^https?:\/\//, '');
    const logoUrl = `${baseUrl}/mira-small-logo.png`;
    const company = this.escapeHtml(params.companyName || 'your new team');
    const firstName = this.escapeHtml((params.name || '').trim().split(/\s+/)[0] || 'there');
    const email = this.escapeHtml(params.email);
    // Joiners get their employee ID when HR approves onboarding (26 Nov 2026).
    const code = params.employeeCode ? this.escapeHtml(params.employeeCode) : 'Given once HR approves your profile';
    const pw = this.escapeHtml(params.tempPassword);
    const font = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
    // Layout from the 16 Nov 2026 design: dark header band with the MIRA mark,
    // a sign-in card pulled up over it, the button, three next steps, a privacy note.
    const step = (n: number, title: string, text: string, last = false) => `
                <tr><td style="padding-bottom:${last ? 6 : 14}px;">
                  <table role="presentation" cellpadding="0" cellspacing="0"><tr>
                    <td valign="top" width="28" style="width:28px;padding:0;">
                      <div style="width:28px;height:28px;background:#eef3ff;border-radius:50%;text-align:center;font-family:${font};font-size:13px;font-weight:700;color:#2f5bea;line-height:28px;">${n}</div>
                    </td>
                    <td style="padding-left:14px;font-family:${font};font-size:15px;line-height:22px;color:#3d4863;"><strong style="color:#0f1e3d;">${title}</strong> ${text}</td>
                  </tr></table>
                </td></tr>`;
    const html = `<!DOCTYPE html>
<html lang="en"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">
  <title>Start your onboarding: your MIRA login</title>
  <style>
    body { margin:0; padding:0; width:100% !important; background:#eef2f8; }
    table { border-collapse:collapse; }
    img { border:0; display:block; }
    a { color:#2f5bea; }
    @media only screen and (max-width:620px) {
      .container { width:100% !important; }
      .px { padding-left:20px !important; padding-right:20px !important; }
      .h1 { font-size:24px !important; line-height:30px !important; }
      .btn a { display:block !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:#eef2f8;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#eef2f8;font-size:1px;line-height:1px;">Your employee ID and temporary password are inside. Sign in to MIRA to begin.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f8;"><tr><td align="center" style="padding:32px 12px;">
    <table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;">

      <tr><td class="px" style="background:#0f1e3d;border-radius:16px 16px 0 0;padding:28px 40px 56px 40px;">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td style="background:#ffffff;border-radius:10px;width:40px;height:40px;text-align:center;vertical-align:middle;">
            <img src="${logoUrl}" width="28" height="23" alt="M" style="display:inline-block;width:28px;height:23px;margin:8px auto;font-family:${font};font-size:20px;font-weight:700;line-height:23px;color:#2f5bea;text-align:center;">
          </td>
          <td style="padding-left:12px;font-family:${font};font-size:18px;font-weight:700;color:#ffffff;letter-spacing:0.3px;">MIRA</td>
          <td style="padding-left:12px;font-family:${font};font-size:13px;color:#9fb0d3;">by ${company}</td>
        </tr></table>
        <h1 class="h1" style="margin:28px 0 0 0;font-family:${font};font-size:30px;line-height:38px;font-weight:700;color:#ffffff;">Welcome to ${company}, ${firstName}.</h1>
        <p style="margin:10px 0 0 0;font-family:${font};font-size:16px;line-height:24px;color:#c4d0ea;">Your onboarding has started. It takes about 15 minutes.</p>
      </td></tr>

      <tr><td class="px" style="background:#ffffff;padding:0 40px 8px 40px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:-32px;background:#ffffff;border:1px solid #dfe5f0;border-radius:12px;box-shadow:0 6px 20px rgba(15,30,61,0.08);">
          <tr><td style="padding:22px 24px 6px 24px;font-family:${font};font-size:15px;font-weight:700;color:#0f1e3d;">Your sign-in details</td></tr>
          <tr><td style="padding:8px 24px 0 24px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
              <tr>
                <td style="padding:12px 0;border-bottom:1px solid #edf0f6;font-family:${font};font-size:14px;color:#64708a;width:38%;">Employee ID</td>
                <td style="padding:12px 0;border-bottom:1px solid #edf0f6;font-family:${font};font-size:15px;font-weight:600;color:#0f1e3d;">${code}</td>
              </tr>
              <tr>
                <td style="padding:12px 0;border-bottom:1px solid #edf0f6;font-family:${font};font-size:14px;color:#64708a;">Login email</td>
                <td style="padding:12px 0;border-bottom:1px solid #edf0f6;font-family:${font};font-size:15px;font-weight:600;color:#0f1e3d;word-break:break-all;">${email}</td>
              </tr>
              <tr>
                <td style="padding:14px 0;font-family:${font};font-size:14px;color:#64708a;">Temporary password</td>
                <td style="padding:14px 0;"><span style="display:inline-block;background:#eef3ff;border:1px dashed #9db4f5;border-radius:8px;padding:7px 12px;font-family:'SFMono-Regular',Menlo,Consolas,'Liberation Mono',monospace;font-size:16px;font-weight:700;letter-spacing:1px;color:#1f3fb5;">${pw}</span></td>
              </tr>
            </table>
          </td></tr>
        </table>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr><td align="center" class="btn" style="padding:30px 0 6px 0;">
            <!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="${loginLink}" style="height:52px;v-text-anchor:middle;width:280px;" arcsize="20%" stroke="f" fillcolor="#2f5bea"><w:anchorlock/><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:16px;font-weight:bold;">Sign in and start onboarding</center></v:roundrect><![endif]-->
            <!--[if !mso]><!-- --><a href="${loginLink}" style="display:inline-block;background:#2f5bea;color:#ffffff;text-decoration:none;font-family:${font};font-size:16px;font-weight:700;line-height:20px;padding:16px 36px;border-radius:10px;">Sign in and start onboarding</a><!--<![endif]-->
          </td></tr>
          <tr><td align="center" style="padding:10px 0 0 0;font-family:${font};font-size:13px;line-height:20px;color:#7a869e;">Button not working? Open <a href="${loginLink}" style="color:#2f5bea;">${loginLabel}</a> in your browser.</td></tr>
        </table>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:32px;">
          <tr><td style="font-family:${font};font-size:16px;font-weight:700;color:#0f1e3d;padding-bottom:14px;">What happens next</td></tr>
          ${step(1, 'Set your own password.', 'You will be asked to do this the first time you sign in.')}
          ${step(2, 'Complete your profile.', 'Add your personal details, bank details, address and emergency contacts, and upload your documents.')}
          ${step(3, 'Submit for HR review.', 'HR will check your details and confirm once everything is approved.', true)}
        </table>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:28px 0 32px 0;background:#fff7e6;border-left:4px solid #f0a92e;border-radius:8px;">
          <tr><td style="padding:14px 18px;font-family:${font};font-size:14px;line-height:21px;color:#6b4a0a;"><strong>Keep this email private.</strong> Do not forward or share it. The temporary password stops working as soon as you set your own.</td></tr>
        </table>
      </td></tr>

      <tr><td class="px" style="background:#f7f9fc;border-top:1px solid #e3e8f1;border-radius:0 0 16px 16px;padding:22px 40px;font-family:${font};font-size:13px;line-height:20px;color:#7a869e;">
        Need help signing in? Reply to this email or contact your HR team.<br>Sent by MIRA on behalf of ${company}.
      </td></tr>

    </table>
  </td></tr></table>
</body></html>`;
    const subject = 'Start your onboarding — your MIRA login';
    try {
      if (this.brevoApiKey) return await this.sendBrevoEmail({ to: params.email, subject, html });
      return await this.sendWithRetry({ from: `"MIRA" <${this.fromEmail}>`, to: params.email, envelope: { from: this.fromEmail, to: params.email }, subject, html });
    } catch (error) {
      this.logger.error(`Failed to send onboarding credentials to ${params.email}: ${this.errorDetail(error)}`);
      throw error;
    }
  }

  /**
   * Asset assigned (26 Nov 2026, point 9): to the person who got the item,
   * admins on CC. Template: templates/asset-assigned.ts.
   */
  async sendAssetAssignedEmail(to: string, cc: string[], params: Omit<AssetAssignedEmail, 'baseUrl'>) {
    const baseUrl = (process.env.APP_URL || 'http://localhost:4200').replace(/\/+$/, '');
    const html = assetAssignedEmailHtml({ ...params, baseUrl });
    const subject = assetAssignedEmailSubject({ ...params, baseUrl });
    const ccList = [...new Set(cc.map(e => e.trim().toLowerCase()).filter(e => e && e !== to.trim().toLowerCase()))];
    try {
      if (this.brevoApiKey) return await this.sendBrevoEmail({ to, cc: ccList, subject, html });
      return await this.sendWithRetry({ from: `"MIRA" <${this.fromEmail}>`, to, cc: ccList, envelope: { from: this.fromEmail, to: [to, ...ccList] }, subject, html });
    } catch (error) {
      this.logger.error(`Failed to send asset assigned email to ${to}: ${this.errorDetail(error)}`);
    }
  }

  /** HR sent the self-service profile back with notes. */
  async sendOnboardingChangesRequestedEmail(email: string, name: string, notes: Record<string, string>, sectionLabels: Record<string, string>) {
    const baseUrl = process.env.APP_URL || 'http://localhost:4200';
    const items = Object.entries(notes).filter(([, v]) => v && v.trim())
      .map(([k, v]) => `<li style="margin: 6px 0;"><strong>${this.escapeHtml(sectionLabels[k] || k)}:</strong> ${this.escapeHtml(v)}</li>`).join('');
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
        <h2 style="color: #0f172a; margin: 0 0 8px;">A few changes needed, ${this.escapeHtml(name)}</h2>
        <p style="color: #475569; font-size: 15px;">HR reviewed your onboarding profile and asked for these updates:</p>
        <ul style="color: #1e293b; font-size: 15px; padding-left: 20px;">${items}</ul>
        <div style="text-align: center; margin: 28px 0;">
          <a href="${baseUrl}/auth/login" style="background: #2563eb; color: #fff; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; display: inline-block;">Update my profile</a>
        </div>
      </div>
    `;
    const subject = 'Your onboarding profile needs a few changes';
    try {
      if (this.brevoApiKey) return await this.sendBrevoEmail({ to: email, subject, html });
      return await this.sendWithRetry({ from: `"MIRA" <${this.fromEmail}>`, to: email, envelope: { from: this.fromEmail, to: email }, subject, html });
    } catch (error) {
      this.logger.error(`Failed to send onboarding changes email to ${email}: ${this.errorDetail(error)}`);
    }
  }

  async sendOnboardingInitiatedEmail(email: string, employeeName: string) {
    const htmlContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 10px;">
        <h2 style="color: #1e3a8a; text-align: center;">Welcome to the Team, ${this.escapeHtml(employeeName)}!</h2>
        <p style="color: #475569; font-size: 16px;">
          Your onboarding process has officially been initiated. We are preparing everything you need to get started. 
          You will receive another email shortly with your login credentials once the setup is complete.
        </p>
        <p style="color: #475569; font-size: 16px;">We are thrilled to have you on board!</p>
      </div>
    `;

    try {
      if (this.brevoApiKey) {
        return await this.sendBrevoEmail({
          to: email,
          subject: 'Your Onboarding Process is Initiated',
          html: htmlContent,
        });
      }
      return await this.sendWithRetry({
        from: `"MIRA" <${this.fromEmail}>`,
        to: email,
        envelope: { from: this.fromEmail, to: email },
        subject: 'Your Onboarding Process is Initiated',
        html: htmlContent,
      });
    } catch (error) {
      this.logger.error(`Failed to send onboarding initiation email to ${email}: ${this.errorDetail(error)}`);
    }
  }

  async sendOnboardingCompletedEmail(email: string, employeeName: string) {
    const crmUrl = process.env.APP_URL || 'http://localhost:4200';
    const htmlContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 10px;">
        <h2 style="color: #0f172a; text-align: center;">Your profile is approved — welcome aboard!</h2>
        <p style="color: #475569; font-size: 16px;">Hi ${this.escapeHtml(employeeName)},</p>
        <p style="color: #475569; font-size: 16px; line-height: 1.6;">
          HR has reviewed and approved your onboarding. You now have full access to MIRA — attendance, leave, payslips, tasks and more.
        </p>
        <div style="background-color: #f8fafc; padding: 15px; border-radius: 6px; margin: 20px 0; border: 1px solid #e2e8f0;">
          <p style="margin: 0 0 10px 0; color: #334155; font-size: 14px;"><strong>Sign in at:</strong> <a href="${crmUrl}/login">${crmUrl}</a></p>
          <p style="margin: 0; color: #334155; font-size: 14px;"><strong>Login email:</strong> ${this.escapeHtml(email)}</p>
        </div>
        <p style="color: #475569; font-size: 14px;">
          Use the password you set during onboarding. Forgot it? Use <b>Forgot password</b> on the sign-in page.
        </p>
      </div>
    `;

    try {
      if (this.brevoApiKey) {
        return await this.sendBrevoEmail({
          to: email,
          subject: 'Your MIRA profile is approved — welcome aboard',
          html: htmlContent,
        });
      }
      return await this.sendWithRetry({
        from: `"MIRA" <${this.fromEmail}>`,
        to: email,
        envelope: { from: this.fromEmail, to: email },
        subject: 'Your MIRA profile is approved — welcome aboard',
        html: htmlContent,
      });
    } catch (error) {
      this.logger.error(`Failed to send onboarding completion email to ${email}: ${this.errorDetail(error)}`);
    }
  }

  async sendManagerOnboardingCompletedEmail(params: {
    managerEmail: string;
    managerName?: string | null;
    employeeName: string;
    employeeCode?: string | null;
    designation?: string | null;
    department?: string | null;
    joiningDate?: Date | string | null;
    workLocation?: string | null;
    employeeEmail?: string | null;
    preview?: boolean;
  }) {
    const value = (item?: string | null) => this.escapeHtml(item?.trim() || 'Not specified');
    const joiningDate = params.joiningDate
      ? new Date(params.joiningDate).toLocaleDateString('en-IN', {
          day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata',
        })
      : 'Not specified';
    const employeeName = this.escapeHtml(params.employeeName);
    const designation = value(params.designation);
    const previewBanner = params.preview
      ? '<div style="padding:10px 24px;background:#fff7ed;color:#9a3412;font-size:12px;font-weight:700;text-align:center;letter-spacing:.04em;">EMAIL DESIGN PREVIEW — DEMONSTRATION DATA</div>'
      : '';

    const detailRows = [
      ['Employee ID', value(params.employeeCode)],
      ['Designation', designation],
      ['Department', value(params.department)],
      ['Official email', value(params.employeeEmail)],
      ['Joining date', this.escapeHtml(joiningDate)],
      ['Work location', value(params.workLocation)],
    ].map(([label, item]) => `
      <tr>
        <td style="padding:11px 0;color:#64748b;font-size:13px;width:42%;border-bottom:1px solid #e8eef6;">${label}</td>
        <td style="padding:11px 0;color:#172554;font-size:13px;font-weight:600;border-bottom:1px solid #e8eef6;">${item}</td>
      </tr>`).join('');

    const htmlContent = `
      <div style="margin:0;padding:24px 12px;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
        <div style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:18px;overflow:hidden;border:1px solid #dbe5f1;box-shadow:0 12px 32px rgba(15,23,42,.10);">
          ${previewBanner}
          <div style="padding:30px 34px;background:linear-gradient(135deg,#0f3d82 0%,#1769c2 100%);color:#ffffff;">
            <div style="font-size:12px;font-weight:700;letter-spacing:.1em;opacity:.82;text-transform:uppercase;">Team update</div>
            <h1 style="font-size:27px;line-height:1.2;margin:10px 0 8px;font-weight:700;">A new team member is ready</h1>
            <p style="margin:0;font-size:15px;line-height:1.5;opacity:.9;">Onboarding is complete and the employee is ready to begin.</p>
          </div>
          <div style="padding:30px 34px 34px;">
            <p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:#334155;">Hi ${value(params.managerName || 'Manager')},</p>
            <p style="margin:0 0 24px;font-size:15px;line-height:1.65;color:#475569;">
              <strong style="color:#0f172a;">${employeeName}</strong> has completed onboarding and will be working under you as <strong style="color:#0f172a;">${designation}</strong>.
            </p>
            <div style="border:1px solid #d9e7fa;border-radius:14px;overflow:hidden;margin:0 0 24px;">
              <div style="padding:17px 20px;background:#eff6ff;">
                <div style="font-size:19px;font-weight:700;color:#123b73;">${employeeName}</div>
                <div style="margin-top:5px;font-size:13px;font-weight:700;color:#1d6ed2;text-transform:uppercase;letter-spacing:.04em;">${designation}</div>
              </div>
              <div style="padding:5px 20px 8px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">${detailRows}</table></div>
            </div>
            <div style="padding:15px 17px;border-left:4px solid #22c55e;background:#f0fdf4;border-radius:7px;color:#166534;font-size:14px;line-height:1.55;">
              Please help ${employeeName} settle into the team, align priorities, and get started on their role.
            </div>
            <p style="margin:25px 0 0;font-size:14px;line-height:1.55;color:#64748b;">Thank you for supporting a smooth start.</p>
          </div>
        </div>
      </div>`;
    const subject = `${params.preview ? 'Preview: ' : ''}New team member onboarded: ${params.employeeName}`;

    try {
      if (this.brevoApiKey) {
        return await this.sendBrevoEmail({ to: params.managerEmail, subject, html: htmlContent });
      }
      return await this.sendWithRetry({
        from: `"MIRA" <${this.fromEmail}>`,
        to: params.managerEmail,
        envelope: { from: this.fromEmail, to: params.managerEmail },
        subject,
        html: htmlContent,
      });
    } catch (error) {
      this.logger.error(`Failed to send manager onboarding email to ${params.managerEmail}: ${this.errorDetail(error)}`);
    }
  }

  async sendInterviewScheduledEmail(email: string, candidateName: string, interviewTitle: string, scheduledAt: string, duration: number, meetingLink: string) {
    const htmlContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 10px;">
        <h2 style="color: #1e3a8a; text-align: center;">Interview Scheduled: ${this.escapeHtml(interviewTitle)}</h2>
        <p style="color: #475569; font-size: 16px;">Hi ${this.escapeHtml(candidateName)},</p>
        <p style="color: #475569; font-size: 16px;">
          We are pleased to inform you that an interview has been scheduled for your application.
        </p>
        <div style="background-color: #f8fafc; padding: 15px; border-radius: 6px; margin: 20px 0; border: 1px solid #e2e8f0;">
          <p style="margin: 0 0 10px 0; color: #334155; font-size: 14px;"><strong>Date & Time:</strong> ${this.escapeHtml(scheduledAt)}</p>
          <p style="margin: 0 0 10px 0; color: #334155; font-size: 14px;"><strong>Duration:</strong> ${duration} minutes</p>
          <p style="margin: 0; color: #334155; font-size: 14px;"><strong>Meeting Link:</strong> <a href="${this.escapeHtml(meetingLink)}">${this.escapeHtml(meetingLink)}</a></p>
        </div>
        <p style="color: #475569; font-size: 16px;">Best regards,<br>The Hiring Team</p>
      </div>
    `;

    try {
      if (this.brevoApiKey) {
        return await this.sendBrevoEmail({
          to: email,
          subject: `Interview Scheduled: ${interviewTitle}`,
          html: htmlContent,
        });
      }
      return await this.sendWithRetry({
        from: `"MIRA" <${this.fromEmail}>`,
        to: email,
        envelope: { from: this.fromEmail, to: email },
        subject: `Interview Scheduled: ${interviewTitle}`,
        html: htmlContent,
      });
    } catch (error) {
      this.logger.error(`Failed to send interview scheduled email to ${email}: ${this.errorDetail(error)}`);
    }
  }

  /** New "Book a demo" request from the public website (18 Dec 2026). */
  async sendDemoRequestEmail(to: string[], d: { id: number; companyName: string; contactName: string; email: string; phone: string; requirement?: string | null; sourcePage?: string | null }) {
    const baseUrl = (process.env.APP_URL || 'http://localhost:4200').replace(/\/+$/, '');
    const row = (k: string, v: string) => `<tr><td style="padding:8px 0;color:#64708a;width:150px;vertical-align:top;">${k}</td><td style="padding:8px 0;color:#0f1e3d;font-weight:600;">${v}</td></tr>`;
    const body = `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        ${row('Company', this.escapeHtml(d.companyName))}
        ${row('Contact person', this.escapeHtml(d.contactName))}
        ${row('Email', `<a href="mailto:${this.escapeHtml(d.email)}" style="color:#2f5bea;">${this.escapeHtml(d.email)}</a>`)}
        ${row('Phone', `<a href="tel:${this.escapeHtml(d.phone)}" style="color:#2f5bea;">${this.escapeHtml(d.phone)}</a>`)}
        ${d.sourcePage ? row('From page', this.escapeHtml(d.sourcePage)) : ''}
      </table>
      ${d.requirement ? `<div style="margin-top:18px;font-size:13px;color:#64708a;">Requirement</div><div style="margin-top:6px;padding:14px 16px;background:#f7f9fc;border:1px solid #e3e8f1;border-radius:10px;white-space:pre-wrap;">${this.escapeHtml(d.requirement)}</div>` : ''}
      <div style="text-align:center;padding:26px 0 4px 0;"><a href="${baseUrl}/settings/demo-requests" style="display:inline-block;background:#2f5bea;color:#ffffff;text-decoration:none;font-weight:700;padding:13px 28px;border-radius:10px;">Open demo requests</a></div>`;
    const html = this.miraShell({ title: 'New demo request', preheader: `${d.contactName} from ${d.companyName} asked for a demo.`, heading: 'New demo request', sub: `${this.escapeHtml(d.contactName)} from ${this.escapeHtml(d.companyName)}`, body, companyName: 'MIRA' });
    for (const addr of to) {
      try { await this.sendMira(addr, `Demo request: ${d.companyName} (#${d.id})`, html); }
      catch (e: any) { this.logger.error(`Demo request email to ${addr} failed: ${e?.message}`); }
    }
  }

  private escapeHtml(value: string | null | undefined): string {
    if (!value) return '';
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
}
