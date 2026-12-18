/**
 * "Built for every team" showcase (monday.com-style): one tab per team, each
 * with a timeline board and teammates' updates popping in one after another.
 */

export interface TimelineRow {
  label: string;
  /** Start and length in columns (0-based, out of `cols.length`). */
  start: number;
  span: number;
  color: string;
  /** Dashed "planned" bar instead of a solid one. */
  planned?: boolean;
}

export interface Activity {
  name: string;
  role: string;
  action: string;
  /** Where the card sits, in % of the board body. */
  x: number;
  y: number;
  /** Avatar gradient and cursor colour. */
  tint: [string, string];
  /** Which corner the cursor points from. */
  cursor: 'tl' | 'br' | 'bl';
}

export interface TeamShow {
  id: string;
  tab: string;
  title: string;
  accent: string;
  body: string;
  link?: string;
  /** Text after “Explore” when it differs from the tab name. */
  linkLabel?: string;
  board: {
    title: string;
    views: string[];
    chips: { text: string; color: string; n: number }[];
    yearLabel: string;
    cols: string[];
    rows: TimelineRow[];
  };
  activity: Activity[];
}

const BLUE = '#1a73e8';
const TEAL = '#14a3a8';
const GREEN = '#1fb370';
const AMBER = '#f2a516';
const PURPLE = '#8b5cf6';
const PINK = '#e5559c';

export const TEAM_SHOWS: TeamShow[] = [
  {
    id: 'hr',
    tab: 'HR',
    title: 'New joiners, from offer to day one.',
    accent: 'Onboarded.',
    body: 'Offer letters, self-service forms and HR review in one flow, so every joiner turns up with a laptop, a login and a manager who knows they’re coming.',
    link: 'hrms',
    board: {
      title: 'Joiners · Q1 2027',
      views: ['Main table', 'Timeline', 'Kanban'],
      chips: [{ text: 'Pending', color: AMBER, n: 3 }, { text: 'In review', color: BLUE, n: 2 }, { text: 'Ready', color: GREEN, n: 4 }],
      yearLabel: 'January 2027',
      cols: ['Wk 1', 'Wk 2', 'Wk 3', 'Wk 4', 'Wk 5', 'Wk 6'],
      rows: [
        { label: 'Offer letters', start: 0, span: 2, color: BLUE },
        { label: 'Self-service forms', start: 1, span: 2, color: TEAL },
        { label: 'Document checks', start: 2, span: 2, color: PURPLE },
        { label: 'Asset handover', start: 3, span: 2, color: AMBER },
        { label: 'Probation set-up', start: 4, span: 2, color: GREEN, planned: true },
      ],
    },
    activity: [
      { name: 'Priya', role: 'HR Manager', action: 'Sent 4 offer letters', x: 46, y: 18, tint: ['#1a73e8', '#5aa2ff'], cursor: 'tl' },
      { name: 'Karan', role: 'New joiner', action: 'Completed their joining form', x: 52, y: 48, tint: ['#14a3a8', '#4fd1c5'], cursor: 'bl' },
      { name: 'Ravi', role: 'IT Admin', action: 'Assigned laptop LT-0412', x: 40, y: 78, tint: ['#e5559c', '#ff8fbf'], cursor: 'br' },
    ],
  },
  {
    id: 'finance',
    tab: 'Finance',
    title: 'Salaries, PF and payslips.',
    accent: 'Paid on time.',
    body: 'Attendance and leave flow straight into the run. Review the exceptions, mark it paid, and every employee gets a payslip in the same minute.',
    link: 'payroll',
    board: {
      title: 'Payroll close · December',
      views: ['Main table', 'Timeline', 'Summary'],
      chips: [{ text: 'Exceptions', color: '#e2445c', n: 3 }, { text: 'Ready', color: BLUE, n: 142 }, { text: 'Paid', color: GREEN, n: 0 }],
      yearLabel: 'December 2026',
      cols: ['24', '25', '26', '27', '28', '29'],
      rows: [
        { label: 'Lock attendance', start: 0, span: 1, color: BLUE },
        { label: 'LOP & leave review', start: 1, span: 2, color: AMBER },
        { label: 'Generate run', start: 2, span: 1, color: PURPLE },
        { label: 'Approve & pay', start: 3, span: 2, color: GREEN },
        { label: 'Payslips out', start: 5, span: 1, color: TEAL, planned: true },
      ],
    },
    activity: [
      { name: 'Isha', role: 'Finance', action: 'Locked attendance for 148 people', x: 46, y: 18, tint: ['#1a73e8', '#5aa2ff'], cursor: 'tl' },
      { name: 'Neel', role: 'HR', action: 'Cleared 3 LOP exceptions', x: 52, y: 48, tint: ['#f2a516', '#ffd166'], cursor: 'bl' },
      { name: 'Super Admin', role: 'Approver', action: 'Approved ₹68.2L net pay', x: 40, y: 78, tint: ['#1fb370', '#6ee7a8'], cursor: 'br' },
    ],
  },
  {
    id: 'ops',
    tab: 'Operations',
    title: 'Shifts, rosters and attendance.',
    accent: 'Sorted.',
    body: 'Assign shifts in bulk, let the roster decide days off, and see who clocked in where, by biometric, GPS or kiosk, without a single phone call.',
    link: 'attendance',
    linkLabel: 'Attendance',
    board: {
      title: 'Roster · Week 51',
      views: ['Main table', 'Timeline', 'Map'],
      chips: [{ text: 'Late', color: AMBER, n: 4 }, { text: 'On leave', color: PURPLE, n: 2 }, { text: 'Present', color: GREEN, n: 61 }],
      yearLabel: 'December 2026',
      cols: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      rows: [
        { label: 'General shift', start: 0, span: 5, color: BLUE },
        { label: 'Night shift', start: 0, span: 4, color: PURPLE },
        { label: 'Field team', start: 1, span: 4, color: TEAL },
        { label: 'Warehouse', start: 2, span: 4, color: AMBER },
        { label: 'Half day Saturday', start: 5, span: 1, color: GREEN, planned: true },
      ],
    },
    activity: [
      { name: 'Ravi', role: 'Ops Manager', action: 'Assigned night shift to 12 people', x: 46, y: 18, tint: ['#8b5cf6', '#c4b5fd'], cursor: 'tl' },
      { name: 'Dev', role: 'Field Engineer', action: 'Clocked in by GPS at Gurgaon', x: 52, y: 48, tint: ['#14a3a8', '#4fd1c5'], cursor: 'bl' },
      { name: 'Anita', role: 'Team Lead', action: 'Approved 2 regularisations', x: 40, y: 78, tint: ['#1fb370', '#6ee7a8'], cursor: 'br' },
    ],
  },
  {
    id: 'sales',
    tab: 'Sales',
    title: 'Leads to quotations.',
    accent: 'Closed.',
    body: 'Website forms land as leads, every lead gets a follow-up date, and quotations go out from templates with the right prices every time.',
    link: 'crm',
    linkLabel: 'CRM',
    board: {
      title: 'Deals · Q1 2027',
      views: ['Main table', 'Timeline', 'Forecast'],
      chips: [{ text: 'At risk', color: '#e2445c', n: 2 }, { text: 'Proposal', color: BLUE, n: 5 }, { text: 'Won', color: GREEN, n: 3 }],
      yearLabel: '2027',
      cols: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'],
      rows: [
        { label: 'Apex Motors', start: 0, span: 2, color: BLUE },
        { label: 'Nova Foods', start: 1, span: 2, color: PINK },
        { label: 'Sterling Infra', start: 1, span: 3, color: GREEN },
        { label: 'Orbit Retail', start: 3, span: 2, color: AMBER },
        { label: 'Lumen Labs', start: 4, span: 2, color: PURPLE, planned: true },
      ],
    },
    activity: [
      { name: 'Kabir', role: 'Sales', action: 'Sent quotation QT-0291', x: 46, y: 18, tint: ['#1a73e8', '#5aa2ff'], cursor: 'tl' },
      { name: 'Website', role: 'Lead form', action: 'New lead: Orbit Retail', x: 52, y: 48, tint: ['#f2a516', '#ffd166'], cursor: 'bl' },
      { name: 'Riya', role: 'Sales Head', action: 'Marked Sterling Infra as Won', x: 40, y: 78, tint: ['#1fb370', '#6ee7a8'], cursor: 'br' },
    ],
  },
  {
    id: 'projects',
    tab: 'Projects',
    title: 'Projects and hours.',
    accent: 'Delivered.',
    body: 'Tasks, timesheets and field visits sit on one project, so you know what got done, who did it and how many hours it really took.',
    link: 'projects',
    board: {
      title: 'Factory rollout',
      views: ['Main table', 'Gantt', 'Timesheets'],
      chips: [{ text: 'Off track', color: '#e2445c', n: 1 }, { text: 'At risk', color: AMBER, n: 2 }, { text: 'On track', color: GREEN, n: 5 }],
      yearLabel: '2027',
      cols: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'],
      rows: [
        { label: 'Site survey', start: 0, span: 1, color: BLUE },
        { label: 'Wiring plan', start: 1, span: 2, color: TEAL },
        { label: 'Panel install', start: 2, span: 3, color: PURPLE },
        { label: 'Testing', start: 4, span: 1, color: AMBER },
        { label: 'Client sign-off', start: 5, span: 1, color: GREEN, planned: true },
      ],
    },
    activity: [
      { name: 'Meera', role: 'Project Manager', action: 'Added a new milestone', x: 46, y: 18, tint: ['#1a73e8', '#5aa2ff'], cursor: 'tl' },
      { name: 'Tarun', role: 'Engineer', action: 'Logged 6h on wiring plan', x: 52, y: 48, tint: ['#14a3a8', '#4fd1c5'], cursor: 'bl' },
      { name: 'Sameer', role: 'Planner', action: 'Moved testing after install', x: 40, y: 78, tint: ['#e5559c', '#ff8fbf'], cursor: 'br' },
    ],
  },
];
