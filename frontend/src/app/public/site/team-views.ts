/**
 * The board inside each team tab. Every team gets the view that suits its
 * work, not the same timeline: a checklist for HR, a payroll summary for
 * Finance, a roster for Operations, a kanban for Sales, a Gantt for Projects.
 */

export type TeamView =
  | { kind: 'checklist'; steps: string[]; people: { name: string; dept: string; done: number }[] }
  | { kind: 'payroll'; kpis: { label: string; value: string; tone: string }[]; depts: { name: string; amount: string; pct: number }[]; exceptions: { name: string; issue: string }[] }
  | { kind: 'roster'; days: string[]; people: { name: string; shifts: ('G' | 'N' | 'F' | 'O' | 'L')[] }[] }
  | { kind: 'kanban'; cols: { name: string; color: string; cards: { name: string; value: string; owner: string }[] }[] }
  | { kind: 'gantt' };

export const SHIFT: Record<string, { label: string; color: string }> = {
  G: { label: 'General', color: '#1a73e8' },
  N: { label: 'Night', color: '#8b5cf6' },
  F: { label: 'Field', color: '#14a3a8' },
  O: { label: 'Off', color: '#e3e7ee' },
  L: { label: 'Leave', color: '#f2a516' },
};

export const TEAM_VIEWS: Record<string, { tabs: string[]; view: TeamView }> = {
  hr: {
    tabs: ['Main table', 'Checklist', 'Kanban'],
    view: {
      kind: 'checklist',
      steps: ['Offer', 'Form', 'Docs', 'Laptop', 'Login'],
      people: [
        { name: 'Ananya Rao', dept: 'Engineering', done: 5 },
        { name: 'Karan Shah', dept: 'Sales', done: 3 },
        { name: 'Meera Nair', dept: 'Finance', done: 4 },
        { name: 'Arjun Das', dept: 'Operations', done: 1 },
        { name: 'Sana Khan', dept: 'Design', done: 2 },
      ],
    },
  },
  finance: {
    tabs: ['Main table', 'Summary', 'Payslips'],
    view: {
      kind: 'payroll',
      kpis: [
        { label: 'Gross pay', value: '₹74.6L', tone: '#1a73e8' },
        { label: 'Deductions', value: '₹6.4L', tone: '#e2445c' },
        { label: 'Net pay', value: '₹68.2L', tone: '#1fb370' },
      ],
      depts: [
        { name: 'Engineering', amount: '₹26.1L', pct: 92 },
        { name: 'Sales', amount: '₹17.4L', pct: 64 },
        { name: 'Operations', amount: '₹14.9L', pct: 55 },
        { name: 'Finance & HR', amount: '₹9.8L', pct: 38 },
      ],
      exceptions: [
        { name: 'Rohit Verma', issue: '2 days LOP' },
        { name: 'Neha Gupta', issue: 'Bank change pending' },
      ],
    },
  },
  ops: {
    tabs: ['Main table', 'Roster', 'Map'],
    view: {
      kind: 'roster',
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      people: [
        { name: 'Ananya Rao', shifts: ['G', 'G', 'G', 'G', 'G', 'O'] },
        { name: 'Karan Shah', shifts: ['F', 'F', 'G', 'F', 'F', 'O'] },
        { name: 'Meera Nair', shifts: ['G', 'L', 'L', 'G', 'G', 'O'] },
        { name: 'Rohit Verma', shifts: ['N', 'N', 'N', 'N', 'O', 'O'] },
        { name: 'Dev Malhotra', shifts: ['F', 'F', 'F', 'G', 'F', 'G'] },
      ],
    },
  },
  sales: {
    tabs: ['Main table', 'Kanban', 'Forecast'],
    view: {
      kind: 'kanban',
      cols: [
        { name: 'New lead', color: '#a3acbd', cards: [{ name: 'Lumen Labs', value: '₹0.9L', owner: 'K' }, { name: 'Orbit Retail', value: '₹2.4L', owner: 'R' }] },
        { name: 'Proposal', color: '#1a73e8', cards: [{ name: 'Apex Motors', value: '₹4.2L', owner: 'K' }, { name: 'Nova Foods', value: '₹1.8L', owner: 'K' }] },
        { name: 'Negotiation', color: '#f2a516', cards: [{ name: 'Crest Pharma', value: '₹3.1L', owner: 'R' }] },
        { name: 'Won', color: '#1fb370', cards: [{ name: 'Sterling Infra', value: '₹9.6L', owner: 'R' }] },
      ],
    },
  },
  projects: {
    tabs: ['Main table', 'Gantt', 'Timesheets'],
    view: { kind: 'gantt' },
  },
};
