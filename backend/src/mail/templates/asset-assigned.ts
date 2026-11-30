/**
 * Asset assigned email (26 Nov 2026, point 9): sent to the person who received
 * the item, with the admin on CC. Same look as the onboarding login email.
 */
export interface AssetAssignedEmail {
  baseUrl: string;
  companyName?: string;
  recipientName: string;
  itemName: string;
  inventoryNo?: string;
  category?: string;
  /** e.g. "2 boxes (24 packets)" or "3 packets" */
  quantityLabel: string;
  assignedOn: string;            // already formatted, e.g. "26 Nov 2026"
  expectedReturn?: string | null; // formatted date, or null for "No return date"
  location?: string | null;
  notes?: string | null;
  photoUrl?: string | null;
  assignedBy?: string | null;
  /** Several items at once (27 Nov 2026): listed in a table with a total. */
  items?: { itemName: string; inventoryNo?: string; quantityLabel: string; returnBy?: string | null; value?: string | null }[];
  totalValue?: string | null;
}

const esc = (v: unknown) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function assetAssignedEmailSubject(p: AssetAssignedEmail): string {
  if (p.items && p.items.length > 1) return `${p.items.length} items assigned to you`;
  return `${p.itemName} assigned to you`;
}

export function assetAssignedEmailHtml(p: AssetAssignedEmail): string {
  const base = p.baseUrl.replace(/\/+$/, '');
  const logoUrl = `${base}/mira-small-logo.png`;
  const link = `${base}/assets/assignments`;
  const font = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const company = esc(p.companyName || 'your company');
  const firstName = esc((p.recipientName || '').trim().split(/\s+/)[0] || 'there');
  const row = (label: string, value: string, last = false) => `
              <tr>
                <td style="padding:12px 0;${last ? '' : 'border-bottom:1px solid #edf0f6;'}font-family:${font};font-size:14px;color:#64708a;width:38%;vertical-align:top;">${label}</td>
                <td style="padding:12px 0;${last ? '' : 'border-bottom:1px solid #edf0f6;'}font-family:${font};font-size:15px;font-weight:600;color:#0f1e3d;">${value}</td>
              </tr>`;
  const ret = p.expectedReturn
    ? esc(p.expectedReturn)
    : '<span style="color:#64708a;font-weight:500;">No return date — this item is yours to keep</span>';
  const many = !!p.items && p.items.length > 1;
  const itemsTable = many ? `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:20px;border:1px solid #dfe5f0;border-radius:12px;">
          <tr><td style="padding:16px 18px 6px 18px;font-family:${font};font-size:15px;font-weight:700;color:#0f1e3d;">Items (${p.items!.length})</td></tr>
          <tr><td style="padding:0 18px 12px 18px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
              <tr>
                <td style="padding:8px 0;border-bottom:1px solid #edf0f6;font-family:${font};font-size:12px;color:#64708a;">Item</td>
                <td style="padding:8px 0;border-bottom:1px solid #edf0f6;font-family:${font};font-size:12px;color:#64708a;">Quantity</td>
                <td style="padding:8px 0;border-bottom:1px solid #edf0f6;font-family:${font};font-size:12px;color:#64708a;">Return by</td>
                <td align="right" style="padding:8px 0;border-bottom:1px solid #edf0f6;font-family:${font};font-size:12px;color:#64708a;">Value</td>
              </tr>${p.items!.map(i => `
              <tr>
                <td style="padding:10px 8px 10px 0;border-bottom:1px solid #edf0f6;font-family:${font};font-size:14px;font-weight:600;color:#0f1e3d;">${esc(i.itemName)}${i.inventoryNo ? `<br><span style="font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:11px;font-weight:500;color:#64708a;">${esc(i.inventoryNo)}</span>` : ''}</td>
                <td style="padding:10px 8px 10px 0;border-bottom:1px solid #edf0f6;font-family:${font};font-size:14px;color:#0f1e3d;">${esc(i.quantityLabel)}</td>
                <td style="padding:10px 8px 10px 0;border-bottom:1px solid #edf0f6;font-family:${font};font-size:14px;color:#0f1e3d;">${i.returnBy ? esc(i.returnBy) : '<span style="color:#64708a;">No return</span>'}</td>
                <td align="right" style="padding:10px 0;border-bottom:1px solid #edf0f6;font-family:${font};font-size:14px;color:#0f1e3d;">${i.value ? esc(i.value) : '—'}</td>
              </tr>`).join('')}${p.totalValue ? `
              <tr>
                <td colspan="3" style="padding:12px 0 2px 0;font-family:${font};font-size:14px;font-weight:700;color:#0f1e3d;">Total value</td>
                <td align="right" style="padding:12px 0 2px 0;font-family:${font};font-size:15px;font-weight:700;color:#0f1e3d;">${esc(p.totalValue)}</td>
              </tr>` : ''}
            </table>
          </td></tr>
        </table>` : '';
  const rows = many ? [
    row('Items', `${p.items!.length} items`),
    row('Assigned on', esc(p.assignedOn)),
    p.location ? row('Location', esc(p.location)) : '',
    p.assignedBy ? row('Assigned by', esc(p.assignedBy)) : '',
    p.notes ? row('Notes', esc(p.notes).replace(/\n/g, '<br>'), true) : '',
  ].filter(Boolean).join('') : [
    row('Item', `${esc(p.itemName)}${p.inventoryNo ? ` <span style="font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:12px;color:#64708a;background:#f1f4f9;border-radius:6px;padding:2px 6px;">${esc(p.inventoryNo)}</span>` : ''}`),
    p.category ? row('Category', esc(p.category)) : '',
    row('Quantity', esc(p.quantityLabel)),
    row('Assigned on', esc(p.assignedOn)),
    row('Return by', ret),
    p.location ? row('Location', esc(p.location)) : '',
    p.assignedBy ? row('Assigned by', esc(p.assignedBy)) : '',
    p.notes ? row('Notes', esc(p.notes).replace(/\n/g, '<br>'), true) : '',
  ].filter(Boolean).join('');
  const anyReturn = many ? p.items!.some(i => i.returnBy) : !!p.expectedReturn;
  const photo = p.photoUrl ? `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:24px;">
          <tr><td style="font-family:${font};font-size:14px;font-weight:700;color:#0f1e3d;padding-bottom:10px;">Handover photo</td></tr>
          <tr><td><a href="${esc(p.photoUrl)}"><img src="${esc(p.photoUrl)}" width="520" alt="Handover photo" style="display:block;width:100%;max-width:520px;height:auto;border-radius:10px;border:1px solid #dfe5f0;"></a></td></tr>
        </table>` : '';
  const returnNote = many
    ? (anyReturn
        ? `<strong>Please return the returnable items by the dates shown.</strong> You are responsible for these items until they are handed back. Report any damage or loss to the admin team straight away.`
        : `<strong>You are responsible for these items.</strong> Report any damage or loss to the admin team straight away.`)
    : p.expectedReturn
    ? `<strong>Please return it by ${esc(p.expectedReturn)}.</strong> You are responsible for this item until it is handed back. Report any damage or loss to the admin team straight away.`
    : `<strong>You are responsible for this item.</strong> Report any damage or loss to the admin team straight away.`;

  return `<!DOCTYPE html>
<html lang="en"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">
  <title>${esc(p.itemName)} assigned to you</title>
  <style>
    body { margin:0; padding:0; width:100% !important; background:#eef2f8; }
    table { border-collapse:collapse; }
    img { border:0; }
    a { color:#2563EB; }
    @media only screen and (max-width:620px) {
      .container { width:100% !important; }
      .px { padding-left:20px !important; padding-right:20px !important; }
      .h1 { font-size:24px !important; line-height:30px !important; }
      .btn a { display:block !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:#eef2f8;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#eef2f8;font-size:1px;line-height:1px;">${esc(p.quantityLabel)} of ${esc(p.itemName)} has been assigned to you.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f8;"><tr><td align="center" style="padding:32px 12px;">
    <table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;">

      <tr><td class="px" style="background:#0f1e3d;border-radius:16px 16px 0 0;padding:28px 40px 56px 40px;">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td style="background:#ffffff;border-radius:10px;width:40px;height:40px;text-align:center;vertical-align:middle;">
            <img src="${logoUrl}" width="28" height="23" alt="M" style="display:inline-block;width:28px;height:23px;margin:8px auto;font-family:${font};font-size:20px;font-weight:700;line-height:23px;color:#2563EB;text-align:center;">
          </td>
          <td style="padding-left:12px;font-family:${font};font-size:18px;font-weight:700;color:#ffffff;letter-spacing:0.3px;">MIRA</td>
          <td style="padding-left:12px;font-family:${font};font-size:13px;color:#9fb0d3;">by ${company}</td>
        </tr></table>
        <h1 class="h1" style="margin:28px 0 0 0;font-family:${font};font-size:30px;line-height:38px;font-weight:700;color:#ffffff;">Hi ${firstName}, ${many ? `${p.items!.length} items have` : 'an item has'} been assigned to you.</h1>
        <p style="margin:10px 0 0 0;font-family:${font};font-size:16px;line-height:24px;color:#c4d0ea;">Please check the details below and keep this email for your records.</p>
      </td></tr>

      <tr><td class="px" style="background:#ffffff;padding:0 40px 8px 40px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:-32px;background:#ffffff;border:1px solid #dfe5f0;border-radius:12px;box-shadow:0 6px 20px rgba(15,30,61,0.08);">
          <tr><td style="padding:22px 24px 6px 24px;font-family:${font};font-size:15px;font-weight:700;color:#0f1e3d;">Assignment details</td></tr>
          <tr><td style="padding:8px 24px 8px 24px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}
            </table>
          </td></tr>
        </table>
${itemsTable}${photo}
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr><td align="center" class="btn" style="padding:30px 0 6px 0;">
            <!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="${link}" style="height:52px;v-text-anchor:middle;width:260px;" arcsize="20%" stroke="f" fillcolor="#2563EB"><w:anchorlock/><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:16px;font-weight:bold;">View my assets in MIRA</center></v:roundrect><![endif]-->
            <!--[if !mso]><!-- --><a href="${link}" style="display:inline-block;background:#2563EB;color:#ffffff;text-decoration:none;font-family:${font};font-size:16px;font-weight:700;line-height:20px;padding:16px 36px;border-radius:10px;">View my assets in MIRA</a><!--<![endif]-->
          </td></tr>
        </table>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:28px 0 32px 0;background:#fff7e6;border-left:4px solid #f0a92e;border-radius:8px;">
          <tr><td style="padding:14px 18px;font-family:${font};font-size:14px;line-height:21px;color:#6b4a0a;">${returnNote}</td></tr>
        </table>
      </td></tr>

      <tr><td class="px" style="background:#f7f9fc;border-top:1px solid #e3e8f1;border-radius:0 0 16px 16px;padding:22px 40px;font-family:${font};font-size:13px;line-height:20px;color:#7a869e;">
        Something not right? Reply to this email or contact the admin team.<br>Sent by MIRA on behalf of ${company}.
      </td></tr>

    </table>
  </td></tr></table>
</body></html>`;
}
