import type { AccountRow } from '../../db/repositories/account.repository';
import { FoundationRepository, toQualityIssue } from '../../db/repositories/foundation.repository';

export class FoundationService {
  constructor(private readonly db: D1Database) {}

  private async allIssues() {
    const repo = new FoundationRepository(this.db);
    const [withoutPrimary, keyOrgs, withoutChannel, dupOrgs, dupContacts] = await Promise.all([
      repo.contactsWithoutPrimary(),
      repo.keyOrgsWithoutOwner(),
      repo.contactsWithoutChannel(),
      repo.duplicateOrganizations(),
      repo.duplicateContacts(),
    ]);
    return [
      ...withoutPrimary.map((row) =>
        toQualityIssue('contact_without_primary', '无主要任职联系人', 'contact', row, '没有当前主要任职'),
      ),
      ...keyOrgs.map((row) =>
        toQualityIssue('key_org_without_owner', '缺负责人重点机构', 'organization_unit', row, '重点机构未指定负责人'),
      ),
      ...withoutChannel.map((row) =>
        toQualityIssue('contact_without_channel', '缺联系方式联系人', 'contact', row, '电话、邮箱和微信均为空'),
      ),
      ...dupOrgs.map((row) =>
        toQualityIssue(
          'duplicate_organization',
          '潜在重复机构',
          'organization_unit',
          row,
          `同级规范名重复：${row.extra ?? row.name}`,
        ),
      ),
      ...dupContacts.map((row) =>
        toQualityIssue('duplicate_contact', '潜在重复联系人', 'contact', row, '手机、邮箱或微信与其他联系人相同'),
      ),
    ];
  }

  async dashboard(actor: AccountRow, canViewCustomerMap: boolean) {
    if (!canViewCustomerMap) {
      return {
        keyOrganizationCount: 0,
        organizationsWithContactsEntered: 0,
        contactCount: 0,
        recentOrganizations: [],
        recentContacts: [],
        myQualityIssues: [],
        qualityIssueTotal: 0,
        canViewCustomerMap: false,
      };
    }
    const repo = new FoundationRepository(this.db);
    const [keyOrganizationCount, organizationsWithContactsEntered, contactCount, recentOrganizations, recentContacts, issues] =
      await Promise.all([
        repo.keyOrganizationCount(),
        repo.organizationsWithContactsEntered(),
        repo.contactCount(),
        repo.recentOrganizations(),
        repo.recentContacts(),
        this.allIssues(),
      ]);
    return {
      keyOrganizationCount,
      organizationsWithContactsEntered,
      contactCount,
      recentOrganizations: recentOrganizations.map((row) => ({
        id: row.id,
        name: row.name,
        createdAt: row.created_at,
      })),
      recentContacts: recentContacts.map((row) => ({
        id: row.id,
        name: row.name,
        createdAt: row.created_at,
      })),
      myQualityIssues: issues.filter((item) => item.ownerAccountId === actor.id),
      qualityIssueTotal: issues.length,
      canViewCustomerMap: true,
    };
  }

  // 2026-08-26 待补资料模块下线，quality() 随 /data-quality/foundation 端点一并停用。
  // async quality() {
  //   const issues = await this.allIssues();
  //   return {
  //     issues,
  //     page: { nextCursor: null, limit: issues.length },
  //   };
  // }
}
