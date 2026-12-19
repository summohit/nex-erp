/**
 * Chat (19 Dec 2026): dummy data for the frontend-first build. Replace with
 * the chat API once the backend exists — the shapes below are the contract.
 */
export type Presence = 'online' | 'away' | 'busy' | 'offline';

export interface ChatPerson {
  id: number;
  name: string;
  initials: string;
  designation: string;
  presence: Presence;
  color: [string, string]; // background, text
  active: boolean;         // only active employees can be picked
}

export interface ChatAttachment {
  kind: 'file' | 'image';
  name: string;
  sizeMb: number;
}

export interface ChatMessage {
  id: number;
  senderId: number;
  at: string;              // ISO
  text?: string;
  attachment?: ChatAttachment;
  replyTo?: { name: string; text: string };
  reactions?: { emoji: string; count: number }[];
  status?: 'sent' | 'read';
  deletedBy?: 'SUPER_ADMIN' | 'SENDER';
  edited?: boolean;
}

export interface ChatConversation {
  id: number;
  isGroup: boolean;
  name: string;            // group name, or the other person's name
  memberIds: number[];
  ownerId?: number;
  pinned?: boolean;
  muted?: boolean;
  unread: number;
  typingId?: number;
  messages: ChatMessage[];
}

export const ME_ID = 1;

export const PEOPLE: ChatPerson[] = [
  { id: 1, name: 'You', initials: 'DA', designation: 'Administrator', presence: 'online', color: ['#dbe9fb', '#0b5cc0'], active: true },
  { id: 2, name: 'Gaurav Singh', initials: 'GS', designation: 'Project Manager', presence: 'online', color: ['#fde7d2', '#8a4a0b'], active: true },
  { id: 3, name: 'Jayant Verma', initials: 'JV', designation: 'Trainee', presence: 'online', color: ['#e6e0fa', '#4b2fb0'], active: true },
  { id: 4, name: 'Prince kumar', initials: 'PK', designation: 'IT', presence: 'away', color: ['#e3f4ea', '#0b6b3a'], active: true },
  { id: 5, name: 'Arshi Badar', initials: 'AB', designation: 'Delivery Head', presence: 'busy', color: ['#fbe3ea', '#8a1f45'], active: true },
  { id: 6, name: 'Rohit Yadav', initials: 'RY', designation: 'Engineer', presence: 'offline', color: ['#dbe9fb', '#0b5cc0'], active: true },
  { id: 7, name: 'Afnan Ali', initials: 'AA', designation: 'Engineer', presence: 'online', color: ['#fde7d2', '#8a4a0b'], active: true },
  { id: 8, name: 'Old Employee', initials: 'OE', designation: 'Left the company', presence: 'offline', color: ['#eeeeee', '#777777'], active: false },
];

const today = (h: number, m: number) => { const d = new Date(); d.setHours(h, m, 0, 0); return d.toISOString(); };
const daysAgo = (n: number, h: number, m: number) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(h, m, 0, 0); return d.toISOString(); };

export const CONVERSATIONS: ChatConversation[] = [
  {
    id: 1, isGroup: true, name: 'Honda site team', memberIds: [1, 2, 3, 4, 5, 6], ownerId: 2, pinned: true, unread: 0, typingId: 3,
    messages: [
      { id: 1, senderId: 2, at: daysAgo(1, 17, 2), text: 'Team, tomorrow we start rack installation at Honda Manesar. Report by 10 AM.', reactions: [{ emoji: '👍', count: 4 }] },
      { id: 2, senderId: 2, at: today(10, 30), text: 'Reached site. @Jayant Verma please bring the switch config and the console cable.' },
      { id: 3, senderId: 2, at: today(10, 31), attachment: { kind: 'file', name: 'Rack layout – Honda.pdf', sizeMb: 2.4 } },
      { id: 4, senderId: 2, at: today(10, 31), attachment: { kind: 'image', name: 'site-01.jpg', sizeMb: 3.1 } },
      { id: 5, senderId: 1, at: today(10, 41), text: 'On my way, will reach in 20 mins.', replyTo: { name: 'Gaurav Singh', text: 'please bring the switch config…' }, status: 'read' },
      { id: 6, senderId: 4, at: today(10, 44), text: "I'll handle the cabling on floor 2. @Everyone lunch at 1:30." },
      { id: 7, senderId: 4, at: today(10, 44), text: '😄 👍' },
    ],
  },
  {
    id: 2, isGroup: false, name: 'Jayant Verma', memberIds: [1, 3], pinned: true, unread: 3, typingId: 3,
    messages: [
      { id: 1, senderId: 3, at: today(10, 40), text: 'Sir, my attendance for 3 and 4 Dec shows absent.' },
      { id: 2, senderId: 3, at: today(10, 41), text: 'Regularization was approved by Gaurav sir.' },
      { id: 3, senderId: 3, at: today(10, 46), text: 'Can you please check?' },
    ],
  },
  {
    id: 3, isGroup: true, name: 'HR announcements', memberIds: [1, 2, 3, 4, 5, 6, 7], ownerId: 5, unread: 2,
    messages: [
      { id: 1, senderId: 5, at: today(9, 14), text: 'Holiday list for 2027 is out. Please check.' },
      { id: 2, senderId: 5, at: today(9, 15), attachment: { kind: 'file', name: 'Holiday list 2027.pdf', sizeMb: 0.4 } },
    ],
  },
  {
    id: 4, isGroup: false, name: 'Arshi Badar', memberIds: [1, 5], unread: 0,
    messages: [{ id: 1, senderId: 5, at: daysAgo(1, 16, 20), text: 'Leave approved for Monday' }],
  },
  {
    id: 5, isGroup: false, name: 'Prince kumar', memberIds: [1, 4], unread: 0,
    messages: [
      { id: 1, senderId: 1, at: daysAgo(4, 12, 0), text: 'Please recheck the km on your travel claim.', status: 'read' },
      { id: 2, senderId: 4, at: daysAgo(4, 12, 5), text: 'Ok sir, will update the claim' },
    ],
  },
  {
    id: 6, isGroup: true, name: 'Delivery – NCR', memberIds: [1, 2, 6, 7], ownerId: 2, unread: 0,
    messages: [{ id: 1, senderId: 6, at: daysAgo(4, 18, 10), text: 'Ticket TKT-0023 closed' }],
  },
  {
    id: 7, isGroup: false, name: 'Rohit Yadav', memberIds: [1, 6], unread: 0,
    messages: [{ id: 1, senderId: 6, at: daysAgo(7, 15, 0), text: 'Thanks!' }],
  },
];
