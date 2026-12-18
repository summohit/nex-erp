/**
 * Home hero (monday.com-style): one board per team chip. Each board has a
 * "live" moment: the cursor clicks one status cell, a card pops up showing
 * who did it, and the cell flips to its new value.
 */

export type Tone = 'green' | 'amber' | 'red' | 'blue' | 'purple' | 'pink' | 'orange' | 'teal' | 'grey';

export interface Cell { text: string; tone?: Tone }

export interface BoardRow {
  name: string;
  /** Initial shown in the owner bubble. */
  owner: string;
  status: Cell;
  tag: Cell;
  date: string;
  extra: string;
}

export interface BoardGroup { name: string; color: string; rows: BoardRow[] }

export interface HeroBoard {
  id: string;
  chip: string;
  title: string;
  views: string[];
  cols: [string, string, string, string, string];
  groups: BoardGroup[];
  /** The animated change: group / row index, the status it becomes, and who did it. */
  live: { group: number; row: number; to: Cell; who: string; action: string };
}

const S = (text: string, tone: Tone): Cell => ({ text, tone });

export const HERO_BOARDS: HeroBoard[] = [
  {
    id: 'hr',
    chip: 'HR',
    title: 'Onboarding · December',
    views: ['Main table', 'Kanban', 'Dashboard'],
    cols: ['Owner', 'Status', 'Department', 'Joining', 'Documents'],
    groups: [
      {
        name: 'This week', color: '#1a73e8',
        rows: [
          { name: 'Ananya Rao', owner: 'P', status: S('Approved', 'green'), tag: S('Engineering', 'blue'), date: 'Dec 15', extra: '6 / 6' },
          { name: 'Karan Shah', owner: 'P', status: S('HR review', 'amber'), tag: S('Sales', 'orange'), date: 'Dec 16', extra: '5 / 6' },
          { name: 'Meera Nair', owner: 'S', status: S('Approved', 'green'), tag: S('Finance', 'teal'), date: 'Dec 17', extra: '6 / 6' },
          { name: 'Arjun Das', owner: 'S', status: S('Form sent', 'grey'), tag: S('Operations', 'purple'), date: 'Dec 18', extra: '2 / 6' },
        ],
      },
      {
        name: 'Next week', color: '#1fb38a',
        rows: [
          { name: 'Sana Khan', owner: 'P', status: S('Offer accepted', 'blue'), tag: S('Design', 'pink'), date: 'Dec 22', extra: '0 / 6' },
          { name: 'Vikram Joshi', owner: 'S', status: S('Offer accepted', 'blue'), tag: S('Engineering', 'blue'), date: 'Dec 23', extra: '0 / 6' },
        ],
      },
    ],
    live: { group: 0, row: 1, to: S('Approved', 'green'), who: 'Priya · HR', action: 'approved Karan’s documents' },
  },
  {
    id: 'finance',
    chip: 'Finance',
    title: 'Payroll · November 2026',
    views: ['Main table', 'Summary', 'Payslips'],
    cols: ['Owner', 'Status', 'Department', 'Net pay', 'LOP'],
    groups: [
      {
        name: 'Salary run', color: '#1a73e8',
        rows: [
          { name: 'Ananya Rao', owner: 'A', status: S('Paid', 'green'), tag: S('Engineering', 'blue'), date: '₹53,660', extra: '0' },
          { name: 'Karan Shah', owner: 'A', status: S('Paid', 'green'), tag: S('Sales', 'orange'), date: '₹37,870', extra: '1' },
          { name: 'Meera Nair', owner: 'A', status: S('Ready', 'blue'), tag: S('Finance', 'teal'), date: '₹60,180', extra: '0' },
          { name: 'Rohit Verma', owner: 'A', status: S('On hold', 'amber'), tag: S('Operations', 'purple'), date: '₹41,250', extra: '2' },
        ],
      },
      {
        name: 'Full & final', color: '#f59e0b',
        rows: [
          { name: 'Neha Gupta', owner: 'A', status: S('Asset recovery', 'amber'), tag: S('Support', 'pink'), date: '₹28,400', extra: '0' },
          { name: 'Amit Singh', owner: 'A', status: S('Paid & frozen', 'grey'), tag: S('Sales', 'orange'), date: '₹19,900', extra: '0' },
        ],
      },
    ],
    live: { group: 0, row: 2, to: S('Paid', 'green'), who: 'Isha · Finance', action: 'marked Meera’s salary paid' },
  },
  {
    id: 'ops',
    chip: 'Operations',
    title: 'Attendance · Today',
    views: ['Main table', 'Roster', 'Map'],
    cols: ['Shift', 'Status', 'Source', 'In', 'Hours'],
    groups: [
      {
        name: 'Noida office', color: '#1a73e8',
        rows: [
          { name: 'Ananya Rao', owner: 'G', status: S('Present', 'green'), tag: S('Biometric', 'blue'), date: '09:02', extra: '7h 10m' },
          { name: 'Karan Shah', owner: 'G', status: S('Late', 'amber'), tag: S('GPS · Noida', 'teal'), date: '09:41', extra: '6h 31m' },
          { name: 'Meera Nair', owner: 'G', status: S('On leave', 'purple'), tag: S('—', 'grey'), date: '—', extra: '—' },
          { name: 'Rohit Verma', owner: 'N', status: S('Present', 'green'), tag: S('Kiosk', 'orange'), date: '08:55', extra: '7h 17m' },
        ],
      },
      {
        name: 'Field team', color: '#1fb38a',
        rows: [
          { name: 'Dev Malhotra', owner: 'F', status: S('On visit', 'blue'), tag: S('GPS · Gurgaon', 'teal'), date: '10:05', extra: '42 km' },
          { name: 'Pooja Mehta', owner: 'F', status: S('Absent', 'red'), tag: S('—', 'grey'), date: '—', extra: '—' },
        ],
      },
    ],
    live: { group: 0, row: 1, to: S('Present', 'green'), who: 'Ravi · Manager', action: 'approved Karan’s regularisation' },
  },
  {
    id: 'sales',
    chip: 'Sales',
    title: 'Pipeline · Q4',
    views: ['Main table', 'Kanban', 'Forecast'],
    cols: ['Owner', 'Stage', 'Source', 'Value', 'Next step'],
    groups: [
      {
        name: 'Hot deals', color: '#1a73e8',
        rows: [
          { name: 'Apex Motors', owner: 'K', status: S('Proposal', 'blue'), tag: S('Website', 'teal'), date: '₹4.2L', extra: 'Demo Fri' },
          { name: 'Nova Foods', owner: 'K', status: S('Quotation sent', 'amber'), tag: S('Referral', 'pink'), date: '₹1.8L', extra: 'Follow up' },
          { name: 'Sterling Infra', owner: 'R', status: S('Won', 'green'), tag: S('LinkedIn', 'blue'), date: '₹9.6L', extra: 'Kick-off' },
          { name: 'Orbit Retail', owner: 'R', status: S('Qualified', 'purple'), tag: S('Website', 'teal'), date: '₹2.4L', extra: 'Call Mon' },
        ],
      },
      {
        name: 'Nurture', color: '#f59e0b',
        rows: [
          { name: 'Lumen Labs', owner: 'K', status: S('New lead', 'grey'), tag: S('Chat', 'orange'), date: '₹0.9L', extra: 'Email' },
          { name: 'Crest Pharma', owner: 'R', status: S('Lost', 'red'), tag: S('Event', 'purple'), date: '₹3.1L', extra: '—' },
        ],
      },
    ],
    live: { group: 0, row: 1, to: S('Won', 'green'), who: 'Kabir · Sales', action: 'closed Nova Foods' },
  },
  {
    id: 'projects',
    chip: 'Projects',
    title: 'Factory automation rollout',
    views: ['Main table', 'Gantt', 'Timesheets'],
    cols: ['Owner', 'Status', 'Phase', 'Due', 'Hours'],
    groups: [
      {
        name: 'Sprint 12', color: '#1a73e8',
        rows: [
          { name: 'Site survey', owner: 'M', status: S('Done', 'green'), tag: S('Discovery', 'purple'), date: 'Dec 09', extra: '14h' },
          { name: 'Wiring plan', owner: 'B', status: S('Working on it', 'amber'), tag: S('Design', 'pink'), date: 'Dec 18', extra: '9h' },
          { name: 'Panel install', owner: 'B', status: S('Stuck', 'red'), tag: S('Build', 'orange'), date: 'Dec 22', extra: '3h' },
          { name: 'Client sign-off', owner: 'M', status: S('Not started', 'grey'), tag: S('Handover', 'teal'), date: 'Dec 30', extra: '0h' },
        ],
      },
    ],
    live: { group: 0, row: 1, to: S('Done', 'green'), who: 'Tarun · Engineer', action: 'finished the wiring plan' },
  },
];

export const TONES: Record<Tone, string> = {
  green: '#1fb370',
  amber: '#f2a516',
  red: '#e2445c',
  blue: '#1a73e8',
  purple: '#8b5cf6',
  pink: '#e5559c',
  orange: '#f97316',
  teal: '#14a3a8',
  grey: '#a3acbd',
};
