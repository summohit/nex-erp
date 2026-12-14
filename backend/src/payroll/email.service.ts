import { Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private transporter: nodemailer.Transporter;

  constructor() {
    this.transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.ethereal.email',
      port: Number(process.env.SMTP_PORT) || 587,
      secure: process.env.SMTP_SECURE === 'true',
      auth: {
        user: process.env.SMTP_USER || 'demo@ces-pl.com',
        pass: process.env.SMTP_PASS || 'demopass',
      },
    });
  }

  async sendPayslipEmail(
    toEmail: string,
    employeeName: string,
    monthName: string,
    year: number,
    pdfBuffer: Buffer,
    /** 14 Dec 2026: a supplementary payslip (money paid later against that month). */
    opts: { supplementary?: boolean; reason?: string } = {},
  ): Promise<boolean> {
    const sup = !!opts.supplementary;
    const esc = (v: string) => String(v || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
    try {
      const mailOptions = {
        from: `"MIRA by CES Tech" <${process.env.SMTP_FROM || 'payroll@ces-pl.com'}>`,
        to: toEmail,
        subject: sup
          ? `Supplementary Payslip for ${monthName} ${year} | MIRA by CES Tech`
          : `Your Salary Payslip for ${monthName} ${year} | MIRA by CES Tech`,
        html: `
          <div style="font-family: Arial, sans-serif; color: #333; line-height: 1.6;">
            <h2>Hello ${employeeName},</h2>
            ${sup
              ? `<p>An additional payment has been made against your salary for <strong>${monthName} ${year}</strong>. Your supplementary payslip is attached as a PDF document.</p>${opts.reason ? `<p><strong>Reason:</strong> ${esc(opts.reason)}</p>` : ''}`
              : `<p>Your salary payslip for <strong>${monthName} ${year}</strong> has been generated and is attached to this email as a PDF document.</p>`}
            <p>Please review the attached document. If you have any questions regarding your earnings or deductions, contact the HR / Payroll department.</p>
            <br/>
            <p>Best regards,<br/><strong>Payroll Team</strong></p>
            <p style="margin-top: 16px; padding-top: 12px; border-top: 1px solid #e2e8f0; color: #94a3b8; font-size: 12px;"><strong style="color: #64748b;">MIRA by CES Tech</strong> · This is an automated email.</p>
          </div>
        `,
        attachments: [
          {
            filename: `${sup ? 'Supplementary_Payslip' : 'Payslip'}_${employeeName.replace(/\s+/g, '_')}_${monthName}_${year}.pdf`,
            content: pdfBuffer,
            contentType: 'application/pdf',
          },
        ],
      };

      const info = await this.transporter.sendMail(mailOptions);
      this.logger.log(`Payslip email sent to ${toEmail}: ${info.messageId}`);
      return true;
    } catch (error) {
      this.logger.error(`Failed to send payslip email to ${toEmail}`, error);
      return false;
    }
  }
}
