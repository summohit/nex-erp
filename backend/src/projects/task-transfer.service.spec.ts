import * as xlsx from 'xlsx';
import { TaskTransferService, TEMPLATE_COLUMNS } from './task-transfer.service';

const fileOf = (rows: any[][]) => {
  const wb = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(wb, xlsx.utils.aoa_to_sheet([[...TEMPLATE_COLUMNS, 'Task ID'], ...rows]), 'task');
  return xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
};

describe('TaskTransferService preview', () => {
  const prisma: any = {
    project: { findMany: jest.fn().mockResolvedValue([{
      id: 7, name: 'Honda Plant', key: 'CES/0625/069', leadId: 1,
      members: [
        { employeeId: 1, role: 'PROJECT_MANAGER' },
        { employeeId: 2, role: 'MEMBER' },
        { employeeId: 3, role: 'TECHNICAL_ARCHITECT' },
      ],
    }]) },
    projectPhase: {
      findMany: jest.fn().mockResolvedValue([{ id: 11, name: 'Implementation' }]),
      count: jest.fn().mockResolvedValue(1),
    },
    employee: { findMany: jest.fn().mockResolvedValue([
      { id: 1, firstName: 'Gaurav', lastName: 'Nogia', employeeCode: '20001', user: { email: 'gaurav@x.com' } },
      { id: 2, firstName: 'Ashish', lastName: 'Sharma', employeeCode: '20002', user: { email: 'ashish@x.com' } },
      { id: 3, firstName: 'Tara', lastName: 'Arch', employeeCode: '20003', user: { email: 'tara@x.com' } },
      { id: 9, firstName: 'Out', lastName: 'Sider', employeeCode: '20009', user: { email: 'out@x.com' } },
    ]) },
    issue: { findMany: jest.fn().mockResolvedValue([{ id: 500, projectId: 7 }]) },
    // No locations set up: the Location column is then optional.
    taskLocation: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const svc = new TaskTransferService(prisma, {} as any);
  const row = (o: Partial<Record<string, any>>) =>
    [...TEMPLATE_COLUMNS, 'Task ID'].map((c) => o[c] ?? '');

  it('accepts a valid new row', async () => {
    const r = await svc.preview(1, fileOf([row({
      'S.No': 1, 'Project Code': 'CES/0625/069', 'Task Name': 'Rack install', Phase: 'Implementation',
      'Assign Hours': 6, 'Assign to': 'ashish@x.com', 'SME / Govern': 'tara@x.com',
      'Start Date': '05/10/2026', 'End Date': '07/10/2026',
    })]));
    expect(r.rows[0]).toMatchObject({ ok: true, action: 'CREATE' });
  });

  it('flags someone who is not on the project', async () => {
    const r = await svc.preview(1, fileOf([row({
      'Project Code': 'CES/0625/069', 'Task Name': 'X', Phase: 'Implementation', 'Assign to': 'out@x.com',
    })]));
    expect(r.rows[0].ok).toBe(false);
    expect(r.rows[0].errors.join()).toMatch(/not on this project/);
  });

  it('flags an SME who is not the PM or Technical Architect', async () => {
    const r = await svc.preview(1, fileOf([row({
      'Project Code': 'CES/0625/069', 'Task Name': 'X', Phase: 'Implementation', 'SME / Govern': 'ashish@x.com',
    })]));
    expect(r.rows[0].errors.join()).toMatch(/PM or Technical Architect/);
  });

  it('flags an unknown project, unknown phase and a bad date', async () => {
    const r = await svc.preview(1, fileOf([row({
      'Project Code': 'NOPE', 'Task Name': 'X', Phase: 'Dreaming', 'Start Date': '31/31/2026',
    })]));
    const e = r.rows[0].errors.join(' | ');
    expect(e).toMatch(/Unknown project/);
    expect(e).toMatch(/Unknown phase/);
    expect(e).toMatch(/not a date/);
  });

  it('turns a row with an existing Task ID into an update', async () => {
    const r = await svc.preview(1, fileOf([row({
      'Project Code': 'CES/0625/069', 'Task Name': 'Renamed', 'Task ID': 500,
    })]));
    expect(r.rows[0]).toMatchObject({ ok: true, action: 'UPDATE' });
  });

  it('matches a re-uploaded row to the task already on the project instead of adding it again', async () => {
    prisma.issue.findMany
      .mockResolvedValueOnce([]) // Task ID look-up: none given
      .mockResolvedValueOnce([
        { id: 601, key: 'K-1', projectId: 7, title: 'Cutover', assigneeId: 1 },
        { id: 602, key: 'K-2', projectId: 7, title: 'Cutover', assigneeId: 2 },
      ]);
    const r = await svc.preview(1, fileOf([
      row({ 'Project Code': 'CES/0625/069', 'Task Name': 'Cutover', Phase: 'Implementation', 'Assign to': 'ashish@x.com' }),
      row({ 'Project Code': 'CES/0625/069', 'Task Name': ' cutover ', Phase: 'Implementation', 'Assign to': 'gaurav@x.com' }),
      row({ 'Project Code': 'CES/0625/069', 'Task Name': 'Cutover', Phase: 'Implementation', 'Assign to': 'gaurav@x.com' }),
    ]));
    expect(r.rows.map((x) => x.action)).toEqual(['UPDATE', 'UPDATE', 'CREATE']);
    expect(r.rows[0].warnings.join()).toMatch(/K-2/);
    expect(r.rows[1].warnings.join()).toMatch(/K-1/);
  });

  it('reads headers with stray spaces like the original template', async () => {
    const wb = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(wb, xlsx.utils.aoa_to_sheet([
      ['S.No', 'Project Name ', 'Project Code ', 'Task Name', 'Task Description ', 'Phase'],
      [1, 'Honda Plant', 'CES/0625/069', 'Survey', 'Walk the site', 'Implementation'],
    ]), 'task');
    const r = await svc.preview(1, xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer);
    expect(r.rows[0]).toMatchObject({ ok: true, title: 'Survey' });
  });
});

describe('TaskTransferService export', () => {
  it('exports a task whose description is longer than an Excel cell allows', async () => {
    const huge = '<p>' + 'x'.repeat(40000) + '</p><img src="data:image/png;base64,' + 'A'.repeat(50000) + '">';
    const prisma: any = {
      project: { findMany: jest.fn().mockResolvedValue([{ id: 7, name: 'P', key: 'K' }]) },
      issue: { findMany: jest.fn().mockResolvedValue([{
        id: 1, key: 'K-1', title: 'T', description: huge, status: 'TODO', estimatedHours: 2,
        prerequisites: null, startDate: null, dueDate: null, createdAt: new Date(), projectId: 7,
        phase: null, assignee: null, members: [], sme: null, blockedBy: [], timeLogs: [],
      }]) },
      projectPhase: { findMany: jest.fn().mockResolvedValue([]) },
      projectMember: { findMany: jest.fn().mockResolvedValue([]) },
      taskLocation: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const buf = await new TaskTransferService(prisma, {} as any).exportTasks(1, {});
    const rows: any[] = xlsx.utils.sheet_to_json(xlsx.read(buf).Sheets['task']);
    expect(rows[0]['Task Description'].length).toBeLessThan(32767);
    expect(rows[0]['Task Description']).not.toMatch(/<p>|base64/);
  });
});

describe('TaskTransferService — the Location column', () => {
  const prisma: any = {
    project: { findMany: jest.fn().mockResolvedValue([{ id: 7, name: 'P', key: 'K', leadId: 1, members: [] }]) },
    projectPhase: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
    employee: { findMany: jest.fn().mockResolvedValue([]) },
    issue: { findMany: jest.fn().mockResolvedValue([]) },
    taskLocation: { findMany: jest.fn().mockResolvedValue([
      { id: 1, name: 'Mumbai', parent: { name: 'Maharashtra' } },
      { id: 2, name: 'Chandigarh', parent: { name: 'Punjab' } },
      { id: 3, name: 'Chandigarh', parent: { name: 'Haryana' } },
    ]) },
  };
  const svc = new TaskTransferService(prisma, {} as any);
  const preview = async (location: string) => (await svc.preview(1, fileOf([
    [...TEMPLATE_COLUMNS, 'Task ID'].map((c) => ({ 'Project Code': 'K', 'Task Name': 'T', Location: location } as any)[c] ?? ''),
  ]))).rows[0];

  it('reads "City, State" and a unique city name', async () => {
    expect((await preview('Mumbai, Maharashtra')).ok).toBe(true);
    expect((await preview('mumbai')).ok).toBe(true);
  });
  it('asks for the state when a city name repeats', async () => {
    expect((await preview('Chandigarh')).errors.join()).toMatch(/more than one state/);
    expect((await preview('Chandigarh, Punjab')).ok).toBe(true);
  });
  it('requires a location on a new task and refuses several', async () => {
    expect((await preview('')).errors.join()).toMatch(/Location is required/);
    expect((await preview('Mumbai; Pune')).errors.join()).toMatch(/one location/);
    expect((await preview('Atlantis')).errors.join()).toMatch(/Unknown location/);
  });
});
