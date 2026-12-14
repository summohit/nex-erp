import { Prisma } from '@prisma/client';
import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PermissionsService } from '../permissions/permissions.service';

@Injectable()
export class MenusService implements OnModuleInit {
  private readonly logger = new Logger(MenusService.name);

  constructor(
    private prisma: PrismaService,
    private permissionsService: PermissionsService,
  ) {}

  async onModuleInit() {
    try {
      const parent = await this.prisma.menu.findFirst({ where: { parentId: null, title: 'MAIN' } });
      if (parent) {
        const perfMenu = await this.prisma.menu.findFirst({ where: { title: 'Performance', parentId: parent.id } });
        if (!perfMenu) {
          await this.prisma.menu.create({
            data: {
              title: 'Performance',
              icon: 'target',
              route: '/performance',
              displayOrder: 4,
              parentId: parent.id,
              isActive: true
            }
          });
          this.logger.log('Performance menu auto-seeded successfully.');
        }

        // One approvals inbox (19 Oct 2026): leave, WFH, regularization,
        // late clock-outs and out-of-office clocks, right below Dashboard.
        const approvalsMenu = await this.prisma.menu.findFirst({ where: { route: '/approvals', parentId: parent.id } });
        if (!approvalsMenu) {
          await this.prisma.menu.create({
            data: { title: 'Approvals', icon: 'check-circle', route: '/approvals', displayOrder: 1, parentId: parent.id, isActive: true },
          });
          this.logger.log('Approvals menu auto-seeded successfully.');
        }

        const offMenu = await this.prisma.menu.findFirst({ where: { title: 'Offboarding', parentId: parent.id } });
        if (!offMenu) {
          await this.prisma.menu.create({
            data: {
              title: 'Offboarding',
              icon: 'door-open', // generic lucide door-open icon
              route: '/offboarding',
              displayOrder: 5,
              parentId: parent.id,
              isActive: true
            }
          });
          this.logger.log('Offboarding menu auto-seeded successfully.');
        }

        const clientsMenu = await this.prisma.menu.findFirst({ where: { title: 'Clients', parentId: parent.id } });
        if (!clientsMenu) {
          await this.prisma.menu.create({
            data: {
              title: 'Clients',
              icon: 'building', 
              route: '/clients',
              displayOrder: 6,
              parentId: parent.id,
              isActive: true
            }
          });
          this.logger.log('Clients menu auto-seeded successfully.');
        }
        const crmMenu = await this.prisma.menu.findFirst({ where: { title: 'CRM', parentId: parent.id } });
        if (!crmMenu) {
          await this.prisma.menu.create({
            data: {
              title: 'CRM',
              icon: 'funnel', 
              route: '/crm/leads',
              displayOrder: 7,
              parentId: parent.id,
              isActive: true
            }
          });
          this.logger.log('CRM menu auto-seeded successfully.');
        }

        const salesMenu = await this.prisma.menu.findFirst({ where: { title: 'Sales', parentId: parent.id } });
        if (!salesMenu) {
          const salesParent = await this.prisma.menu.create({
            data: {
              title: 'Sales',
              icon: 'shopping-cart',
              displayOrder: 8,
              parentId: parent.id,
              isActive: true
            }
          });
          
          await this.prisma.menu.createMany({
            data: [
              { title: 'Quotations', route: '/sales/quotations', displayOrder: 1, parentId: salesParent.id, isActive: true },
              { title: 'Sales Orders', route: '/sales/orders', displayOrder: 2, parentId: salesParent.id, isActive: true },
              { title: 'Point of Sale', route: '/sales/pos', displayOrder: 3, parentId: salesParent.id, isActive: true }
            ]
          });
          this.logger.log('Sales menu auto-seeded successfully.');
        }
        
        // ── Notice Board ───────────────────────────────────────────────
        // Its own item rather than a settings page: a notice is something the
        // whole company reads, not a preference somebody configures, and
        // burying it three levels down is how announcements go unread.
        //
        // The old Settings > Notice Board row is retired below rather than
        // moved, so an install that seeded it before this change converges on
        // the same sidebar as a fresh one.
        const noticeBoard = await this.prisma.menu.findFirst({
          where: { route: '/notices', parentId: parent.id },
        });
        if (!noticeBoard) {
          await this.prisma.menu.create({
            data: {
              title: 'Notice Board',
              route: '/notices',
              icon: 'megaphone',
              displayOrder: 7,
              parentId: parent.id,
              isActive: true,
            },
          });
          this.logger.log('Notice Board menu auto-seeded successfully.');
        }

        const { count: retiredNoticeRows } = await this.prisma.menu.updateMany({
          where: { route: '/settings/notices', isActive: true },
          data: { isActive: false },
        });
        if (retiredNoticeRows > 0) {
          this.logger.log('Notice Board moved out of Settings to the top level.');
        }

        // ── Document Vault (14 Dec 2026) ───────────────────────────────
        // Its own app in its own browser tab: the sidebar opens /vault in a
        // new tab rather than inside MIRA's layout.
        const vaultMenu = await this.prisma.menu.findFirst({
          where: { route: '/vault', parentId: parent.id },
        });
        if (!vaultMenu) {
          await this.prisma.menu.create({
            data: {
              title: 'Document Vault',
              route: '/vault',
              icon: 'folder-lock',
              displayOrder: 8,
              parentId: parent.id,
              isActive: true,
            },
          });
          this.logger.log('Document Vault menu auto-seeded successfully.');
        }

        // ── Delivery ───────────────────────────────────────────────────
        // Projects is a section, not a link: Projects, Tasks, Timesheet and
        // Client Visits live under it. Reconciled on every boot rather than
        // seeded once, so an install that predates the Delivery module and one
        // created from prisma/seed-menus.ts converge on the same sidebar.
        //
        // Project Tickets and Project Reports are deliberately absent until
        // the screens behind them exist — a menu row that leads nowhere is
        // worse than a missing one.
        const deliveryMenu = await this.prisma.menu.findFirst({
          where: { parentId: parent.id, OR: [{ title: 'Delivery' }, { route: '/projects' }] },
        });

        if (deliveryMenu) {
          if (deliveryMenu.title !== 'Delivery' || deliveryMenu.route !== null) {
            await this.prisma.menu.update({
              where: { id: deliveryMenu.id },
              // Route cleared: a parent that is both a link and a section
              // renders as a dead click target once it has children, which is
              // why CRM was given the same treatment.
              data: { title: 'Delivery', route: null, icon: deliveryMenu.icon || 'kanban' },
            });
            this.logger.log('Projects menu promoted to the Delivery section.');
          }

          const deliveryChildren = [
            { title: 'Projects', route: '/projects', displayOrder: 1 },
            { title: 'Tasks', route: '/tasks', displayOrder: 2 },
            { title: 'Timesheet', route: '/timesheets', displayOrder: 3 },
            // Planned trips: raised, approved, and clocked against the site.
            // The employee's own trip for today (/field-visits/my) is reached
            // from a button on this page, not a sidebar row of its own.
            { title: 'Field Visits', route: '/field-visits/requests', displayOrder: 4 },
            // Finance and the super admin watch today's journeys on a map (16 Oct 2026).
            { title: 'Live Field Visits', route: '/field-visits/live', displayOrder: 5 },
            // §4: additional-hours requests across every project. "Approval"
            // because what waits here is someone's sign-off, not a ticket.
            { title: 'Approval Requests', route: '/task-requests', displayOrder: 6 },
          ];

          for (const child of deliveryChildren) {
            const existing = await this.prisma.menu.findFirst({
              where: { parentId: deliveryMenu.id, route: child.route },
            });
            if (existing) {
              const updates: any = {};
              if (!existing.isActive) updates.isActive = true;
              // Renamed in place so installs from before the rename converge on
              // "Client Visits" too, not just fresh seeds.
              if (existing.title !== child.title) updates.title = child.title;
              // Order reconciles too. Without this, inserting a row into the
              // middle of the list above leaves older installs with two
              // children on the same displayOrder, and the sidebar order comes
              // down to whatever the database happens to return.
              if (existing.displayOrder !== child.displayOrder) {
                updates.displayOrder = child.displayOrder;
              }
              if (Object.keys(updates).length > 0) {
                await this.prisma.menu.update({ where: { id: existing.id }, data: updates });
              }
              continue;
            }
            await this.prisma.menu.create({
              data: { ...child, parentId: deliveryMenu.id, isActive: true },
            });
            this.logger.log(`Delivery > ${child.title} menu auto-seeded successfully.`);
          }

          // My Field Visit is off the sidebar; the Field Visits page links to it.
          const { count: hiddenMyVisit } = await this.prisma.menu.updateMany({
            where: { route: '/field-visits/my', isActive: true },
            data: { isActive: false },
          });
          if (hiddenMyVisit > 0) {
            this.logger.log('My Field Visit removed from the sidebar; reached from Field Visits.');
          }

          // Client Visits is off the sidebar.
          //
          // Two entries a click apart called "Client Visits" and "Field
          // Visits" read as the same thing, and they are not: one is the log
          // of trips people started from the app, the other is a trip somebody
          // approved. The log is being folded into the Field Visits section
          // rather than sitting beside it, so the row goes now and the merge
          // follows.
          //
          // Only the menu row. /field-visits still serves, and the project
          // detail's Client Visits tab and the CRM widget still reach it.
          const { count: movedFieldVisits } = await this.prisma.menu.updateMany({
            where: { route: '/field-visits', isActive: true },
            data: { isActive: false },
          });
          if (movedFieldVisits > 0) {
            this.logger.log('Client Visits removed from the sidebar; the page itself still serves.');
          }
        }

        // Tickets is reached from the header (next to Create), not the sidebar.
        // Deactivate any Tickets rows left behind by earlier seeds.
        const { count: deactivated } = await this.prisma.menu.updateMany({
          where: { route: '/crm/tickets', isActive: true },
          data: { isActive: false },
        });
        if (deactivated > 0) {
          this.logger.log(`Removed ${deactivated} Tickets menu entry from the sidebar.`);
        }

        // Ensure Leads stays as a CRM sub-item
        const crmParent = await this.prisma.menu.findFirst({ where: { title: 'CRM', parentId: parent.id } });
        if (crmParent) {
          const leadsSubMenu = await this.prisma.menu.findFirst({ where: { title: 'Leads', parentId: crmParent.id } });
          if (!leadsSubMenu && crmParent.route) {
            await this.prisma.menu.create({
              data: {
                title: 'Leads',
                icon: 'funnel',
                route: '/crm/leads',
                displayOrder: 1,
                parentId: crmParent.id,
                isActive: true,
              },
            });
            await this.prisma.menu.update({ where: { id: crmParent.id }, data: { route: null } });
          }

          // Ensure Lead Contacts is a CRM sub-item directly below Leads
          const leadContactsSubMenu = await this.prisma.menu.findFirst({ where: { title: 'Lead Contacts', parentId: crmParent.id } });
          if (!leadContactsSubMenu) {
            await this.prisma.menu.create({
              data: {
                title: 'Lead Contacts',
                icon: 'funnel',
                route: '/crm/lead-contacts',
                displayOrder: 2,
                parentId: crmParent.id,
                isActive: true,
              },
            });
            this.logger.log('Lead Contacts menu auto-seeded successfully.');
          } else {
            // Existing installations may have an old/inactive row. Keep this
            // quick link visible and pointing at the CRM Lead Contacts view.
            await this.prisma.menu.update({
              where: { id: leadContactsSubMenu.id },
              data: { route: '/crm/lead-contacts', displayOrder: 2, isActive: true },
            });
          }
        }

        // Follow-Ups menu is now accessible via the CRM Leads Board, not the sidebar
      }

      // Also ensure Payroll Rules is under Settings
      const settingsParent = await this.prisma.menu.findFirst({ where: { title: 'Settings', parentId: { not: null } } });
      if (settingsParent) {
        const payrollRulesMenu = await this.prisma.menu.findFirst({ where: { title: 'Payroll Rules', parentId: settingsParent.id } });
        if (!payrollRulesMenu) {
          await this.prisma.menu.create({
            data: {
              title: 'Payroll Rules',
              route: '/settings/payroll',
              displayOrder: 10,
              parentId: settingsParent.id,
              isActive: true
            }
          });
          this.logger.log('Payroll Rules menu auto-seeded successfully.');
        }

      }

      // Profile Completion under Employees (HR's document drive, 16 Oct 2026).
      const employeesMenu = await this.prisma.menu.findFirst({ where: { route: '/employees', parentId: { not: null } } });
      if (employeesMenu) {
        const exists = await this.prisma.menu.findFirst({ where: { route: '/employees/profile-completion' } });
        if (!exists) {
          await this.prisma.menu.create({
            data: {
              title: 'Profile Completion',
              route: '/employees/profile-completion',
              displayOrder: 5,
              parentId: employeesMenu.id,
              isActive: true,
            },
          });
          this.logger.log('Profile Completion menu auto-seeded successfully.');
        }
        // 11 Dec 2026: Account controls (bank / name approvals, account freeze) — Super Admin only.
        if (!(await this.prisma.menu.findFirst({ where: { route: '/account-controls' } }))) {
          await this.prisma.menu.create({
            data: { title: 'Account Controls', route: '/account-controls', displayOrder: 6, parentId: employeesMenu.id, isActive: true },
          });
          this.logger.log('Account Controls menu auto-seeded successfully.');
        }
      }

      // Also ensure Lead Forms is under CRM
      const crmSection = await this.prisma.menu.findFirst({ where: { title: 'CRM', parentId: { not: null } } });
      if (crmSection) {
        const leadFormsMenu = await this.prisma.menu.findFirst({ where: { title: 'Lead Forms', parentId: crmSection.id } });
        if (!leadFormsMenu) {
          await this.prisma.menu.create({
            data: {
              title: 'Lead Forms',
              route: '/crm/lead-forms',
              displayOrder: 20,
              parentId: crmSection.id,
              isActive: true
            }
          });
          this.logger.log('Lead Forms menu auto-seeded successfully.');
        }
        // Website Chat moved out of CRM into its own sidebar group (22 Oct 2026).
        await this.prisma.menu.updateMany({
          where: { route: '/crm/chat-inbox', isActive: true },
          data: { isActive: false },
        });
        let chatGroup = await this.prisma.menu.findFirst({
          where: { title: 'Website Chat', parentId: crmSection.parentId },
        });
        if (!chatGroup) {
          chatGroup = await this.prisma.menu.create({
            data: {
              title: 'Website Chat',
              icon: 'message-circle',
              displayOrder: crmSection.displayOrder,
              parentId: crmSection.parentId,
              isActive: true,
            },
          });
          const tabs = [
            ['Inbox', '/website-chat/inbox'],
            ['Knowledge Base', '/website-chat/knowledge-base'],
            ['Widgets', '/website-chat/widgets'],
          ];
          await this.prisma.menu.createMany({
            data: tabs.map(([title, route], i) => ({
              title, route, displayOrder: i + 1, parentId: chatGroup!.id, isActive: true,
            })),
          });
          this.logger.log('Website Chat menu auto-seeded successfully.');
        }
      }

      // ── Payroll → Pay Profiles (Payroll plan Phase 2) ──────────────
      // After Salary Structure, under the existing Payroll & Expenses group.
      const payrollGroup = await this.prisma.menu.findFirst({ where: { route: '/payroll', parentId: { not: null } } });
      if (payrollGroup) {
        const payProfiles = await this.prisma.menu.findFirst({ where: { route: '/payroll/pay-profiles' } });
        if (!payProfiles) {
          const last = await this.prisma.menu.findFirst({ where: { parentId: payrollGroup.id }, orderBy: { displayOrder: 'desc' } });
          await this.prisma.menu.create({
            data: { title: 'Pay Profiles', route: '/payroll/pay-profiles', displayOrder: (last?.displayOrder ?? 0) + 1, parentId: payrollGroup.id, isActive: true },
          });
          this.logger.log('Pay Profiles menu auto-seeded successfully.');
        }
      }

    } catch (err) {
      this.logger.error('Failed to auto-seed menus:', err);
    }
  }


  async getSidebarMenus(companyId: number, userId: number, roleName: string) {
    // 1. Fetch all active menus (system global + company specific)
    const menus = await this.prisma.menu.findMany({
      where: {
        isActive: true,
        OR: [
          { companyId: null },
          { companyId: companyId }
        ]
      },
      include: {
        children: {
          where: { isActive: true },
          orderBy: { displayOrder: 'asc' },
          include: {
            children: {
              where: { isActive: true },
              orderBy: { displayOrder: 'asc' }
            }
          }
        }
      },
      orderBy: { displayOrder: 'asc' }
    });

    // 2. Format to JSON structure
    const tree = menus.filter(m => m.parentId === null);
    
    let formattedMenus = tree.map(section => ({
      title: section.title,
      items: section.children.map(item => {
        // Existing databases can still contain the old menu row. It must never
        // be sent to a client: Attendance is now the single entry point and
        // decides between company-wide and self attendance from the role.
        const children = item.children.filter(sub => sub.route !== '/attendance/all');
        return {
          id: item.route ? item.route.replace('/', '') : item.title.toLowerCase().replace(/ /g, '-'),
          title: item.title,
          icon: item.icon,
          route: item.route,
          subItems: children.length > 0 ? children.map(sub => ({
            id: sub.route === '/careers' ? 'recruitment/careers-page' : (sub.route ? sub.route.replace('/', '') : sub.title.toLowerCase().replace(/ /g, '-')),
            title: sub.title,
            route: sub.route,
            external: sub.openInNewTab
          })) : undefined
        };
      })
    }));

    // 3. Superadmin gets everything
    if (roleName === 'SUPERADMIN') {
      // Add 'overview' implicitly as it's the dashboard
      return formattedMenus;
    }

    // 4. What the role opens (shared with Roles & Permissions → User Access, 5 Dec 2026)
    const allowedModules = await this.permissionsService.roleMenuModules(companyId, userId, roleName);

    // Website Chat is never granted by the role alone here: the super admin's
    // per-person overrides win over the role (PermissionsService.websiteChatTabs).
    for (const m of [...allowedModules]) if (m.startsWith('website-chat')) allowedModules.delete(m);
    (await this.permissionsService.websiteChatTabs(companyId, userId, roleName)).forEach((t) => allowedModules.add(t));

    // 5 Dec 2026: the person's own Allow / Deny wins over the role.
    for (const [key, granted] of await this.permissionsService.userOverrides(userId)) {
      if (key.includes('#') || key.startsWith('website-chat')) continue;
      if (granted) allowedModules.add(key); else allowedModules.delete(key);
    }

    // 5. Filter the formatted menus
    const filteredMenus = formattedMenus.map(section => {
      // Filter items in section
      const validItems = section.items.filter(item => {
        // If it has subitems, keep it if AT LEAST ONE subitem is allowed
        if (item.subItems && item.subItems.length > 0) {
          item.subItems = item.subItems.filter(sub =>
            allowedModules.has(sub.id)
            && sub.route !== '/account-controls' // Super Admin only (11 Dec 2026)
            && ![
              '/assets/inventory?setup=category',
              '/assets/inventory?setup=brand',
              '/assets/inventory?setup=subcategory',
              '/assets/inventory?setup=vendor',
            ].includes(sub.route ?? '')
          );
          return item.subItems.length > 0;
        }
        // If no subitems, check if parent itself is allowed
        return allowedModules.has(item.id) || item.id === 'overview';
      });

      return {
        ...section,
        items: validItems
      };
    }).filter(section => section.items.length > 0);

    return filteredMenus;
  }

  // ── Per-user sidebar order (16 Nov 2026) ─────────────────────────────────
  // Only the order is personal: which menus a person sees still comes from
  // the role filter above, so a saved id they may no longer open is ignored.

  async getMenuOrder(userId: number): Promise<MenuOrder | null> {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { menuOrder: true } });
    return cleanMenuOrder(u?.menuOrder);
  }

  async saveMenuOrder(userId: number, raw: unknown): Promise<MenuOrder | null> {
    const order = raw == null ? null : cleanMenuOrder(raw);
    await this.prisma.user.update({ where: { id: userId }, data: { menuOrder: (order ?? Prisma.DbNull) as any } });
    return order;
  }
}

export interface MenuOrder {
  modules: string[];
  subs: Record<string, string[]>;
}

/** Keeps only lists of short string ids; anything else is dropped. */
export function cleanMenuOrder(raw: unknown): MenuOrder | null {
  if (!raw || typeof raw !== 'object') return null;
  const ids = (v: unknown) => Array.isArray(v)
    ? [...new Set(v.filter((x) => typeof x === 'string' && x.length <= 120))].slice(0, 200) as string[]
    : [];
  const r = raw as any;
  const subs: Record<string, string[]> = {};
  if (r.subs && typeof r.subs === 'object') {
    for (const [k, v] of Object.entries(r.subs).slice(0, 100)) {
      const list = ids(v);
      if (k.length <= 120 && list.length) subs[k] = list;
    }
  }
  const modules = ids(r.modules);
  return modules.length || Object.keys(subs).length ? { modules, subs } : null;
}
