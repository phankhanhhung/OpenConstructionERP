import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ClipboardCheck, FolderOpen, HardHat } from 'lucide-react';
import { Badge, Card, CardHeader, EmptyState, ErrorState, PageHeader, Skeleton } from '@/shared/ui';
import { getErrorMessage } from '@/shared/lib/api';
import { useProjectContextStore } from '@/stores/useProjectContextStore';
import { fetchAccess, fetchRevisions } from './api';
import { ProcurementPanel } from './ProcurementPanel';
import { SchedulePanel } from './SchedulePanel';
import { pending } from './data/acceptance';
import { WorkPackagesPanel } from './WorkPackagesPanel';
import { useProjectFromUrl } from './useProjectFromUrl';

type ChecklistItem = {
  id: string;
  title: string;
  hint: string;
  to: string;
};

function checklistKey(projectId: string): string {
  return `design:orchestration:checklist:${projectId}`;
}

export default function OrchestrationWorkspacePage() {
  const { t } = useTranslation();
  useProjectFromUrl();
  const projectId = useProjectContextStore((s) => s.activeProjectId);
  if (!projectId) {
    return (
      <EmptyState
        icon={<FolderOpen size={28} aria-hidden />}
        title={t('design.brief.no_project', { defaultValue: 'No active project' })}
        description={t('design.orchestrator.no_project_hint', { defaultValue: 'Select a project to open the construction orchestration workspace.' })}
      />
    );
  }
  return <OrchestrationWorkspace key={projectId} projectId={projectId} />;
}

function OrchestrationWorkspace({ projectId }: { projectId: string }) {
  const { t, i18n } = useTranslation();
  const accessQ = useQuery({ queryKey: ['design-access', projectId], queryFn: () => fetchAccess(projectId) });
  const revisionsQ = useQuery({ queryKey: ['design-revisions', projectId], queryFn: () => fetchRevisions(projectId) });
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  const checks = useMemo<ChecklistItem[]>(
    () => [
      {
        id: 'space-logistics',
        title: t('design.orchestrator.check.space', { defaultValue: 'Không gian thi công & logistics theo khu vực' }),
        hint: t('design.orchestrator.check.space_hint', { defaultValue: 'Kiểm tra gate, laydown, tuyến vận chuyển, phân bổ mặt bằng theo stage.' }),
        to: `/projects/${projectId}/site-logistics`,
      },
      {
        id: 'temporary-works',
        title: t('design.orchestrator.check.temp', { defaultValue: 'Temporary works + permit gate' }),
        hint: t('design.orchestrator.check.temp_hint', { defaultValue: 'Ràng buộc permit to load/strike trước khi mở công đoạn tiếp theo.' }),
        to: `/projects/${projectId}/temporary-works`,
      },
      {
        id: 'quality-holdpoints',
        title: t('design.orchestrator.check.quality', { defaultValue: 'Hold points chất lượng / nghiệm thu' }),
        hint: t('design.orchestrator.check.quality_hint', { defaultValue: 'Gắn điều kiện bàn giao công đoạn, checklist và bằng chứng chất lượng.' }),
        to: `/projects/${projectId}/construction-control`,
      },
      {
        id: 'resource-capability',
        title: t('design.orchestrator.check.resources', { defaultValue: 'Năng lực nguồn lực & kỹ năng theo tổ đội' }),
        hint: t('design.orchestrator.check.resources_hint', { defaultValue: 'Đồng bộ kỹ năng, level, headcount và năng lực máy thiết bị.' }),
        to: `/projects/${projectId}/plant-register`,
      },
      {
        id: 'supply-constraints',
        title: t('design.orchestrator.check.supply', { defaultValue: 'Ràng buộc cung ứng / gói mua sắm' }),
        hint: t('design.orchestrator.check.supply_hint', { defaultValue: 'Rà lead time, package impact, chiến lược tender theo thay đổi thiết kế.' }),
        to: `/projects/${projectId}/procurement-concept`,
      },
      {
        id: 'schedule-window',
        title: t('design.orchestrator.check.schedule', { defaultValue: 'Cửa sổ thời gian thi công / chuỗi công tác' }),
        hint: t('design.orchestrator.check.schedule_hint', { defaultValue: 'Xác nhận sequence, critical path, và tác động theo revision.' }),
        to: `/schedule?project_id=${encodeURIComponent(projectId)}`,
      },
    ],
    [projectId, t],
  );

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(checklistKey(projectId));
      const parsed = raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
      setChecked(parsed && typeof parsed === 'object' ? parsed : {});
    } catch {
      setChecked({});
    }
  }, [projectId]);

  const toggleCheck = (id: string) => {
    setChecked((cur) => {
      const next = { ...cur, [id]: !cur[id] };
      try {
        window.localStorage.setItem(checklistKey(projectId), JSON.stringify(next));
      } catch {
        // Storage blocked: state still works for this session.
      }
      return next;
    });
  };

  const revisions = revisionsQ.data ?? [];
  const waiting = pending(revisions);
  const latestPublished = revisions.find((r) => r.status === 'published') ?? null;
  const activeRevision = waiting[0] ?? latestPublished ?? null;
  const canManage = !!accessQ.data?.can_accept;
  const checksDone = checks.reduce((sum, item) => sum + (checked[item.id] ? 1 : 0), 0);

  return (
    <div className="flex flex-col gap-5 animate-fade-in" data-testid="design-orchestrator-workspace">
      <PageHeader
        srTitle={t('design.orchestrator.title', { defaultValue: 'Construction Orchestration Workspace' })}
        subtitle={t('design.orchestrator.subtitle', {
          defaultValue:
            'Một workspace duy nhất để chốt tổ hợp phương pháp thi công, phân công nguồn lực và kiểm soát ràng buộc thi công thực địa.',
        })}
      />

      <Card padding="none">
        <CardHeader
          className="px-4 pt-4 pb-2"
          title={t('design.orchestrator.lanes', { defaultValue: 'Control tower lanes' })}
          subtitle={t('design.orchestrator.lanes_subtitle', {
            defaultValue: 'Đi vào từng lane nghiệp vụ để cập nhật ràng buộc trước khi chốt kế hoạch tổ chức thi công.',
          })}
        />
        <div className="grid gap-3 px-4 pb-4 md:grid-cols-2 xl:grid-cols-3">
          <Lane
            title={t('design.orchestrator.lane.design', { defaultValue: 'Design & Method' })}
            items={[
              { label: t('design.orchestrator.link.overview', { defaultValue: 'Design overview' }), to: '/design/overview' },
              { label: t('design.orchestrator.link.acceptance', { defaultValue: 'Revision acceptance' }), to: '/design/acceptance' },
              { label: t('design.orchestrator.link.estimate', { defaultValue: 'Estimate impact' }), to: '/design/estimate' },
            ]}
          />
          <Lane
            title={t('design.orchestrator.lane.execution', { defaultValue: 'Execution constraints' })}
            items={[
              { label: t('design.orchestrator.link.logistics', { defaultValue: 'Site logistics' }), to: `/projects/${projectId}/site-logistics` },
              { label: t('design.orchestrator.link.prep', { defaultValue: 'Site mobilisation' }), to: `/projects/${projectId}/site-prep` },
              { label: t('design.orchestrator.link.tempworks', { defaultValue: 'Temporary works' }), to: `/projects/${projectId}/temporary-works` },
            ]}
          />
          <Lane
            title={t('design.orchestrator.lane.assurance', { defaultValue: 'Quality, safety & procurement' })}
            items={[
              { label: t('design.orchestrator.link.quality', { defaultValue: 'Construction control' }), to: `/projects/${projectId}/construction-control` },
              { label: t('design.orchestrator.link.forms', { defaultValue: 'Forms & checklists' }), to: '/forms' },
              { label: t('design.orchestrator.link.procurement', { defaultValue: 'Procurement concept' }), to: `/projects/${projectId}/procurement-concept` },
            ]}
          />
        </div>
      </Card>

      <Card padding="none">
        <CardHeader
          className="px-4 pt-4 pb-2"
          title={t('design.orchestrator.checklist', { defaultValue: 'Checklist các lắt léo chuyên ngành' })}
          subtitle={t('design.orchestrator.checklist_subtitle', {
            defaultValue: 'Đánh dấu khi từng nhóm dữ liệu đã đủ để kế hoạch thi công không bị “đẹp số nhưng vỡ thực địa”.',
          })}
        />
        <div className="px-4 pb-4">
          <div className="mb-3 flex items-center gap-2 text-sm">
            <Badge size="sm" variant={checksDone === checks.length ? 'success' : 'warning'}>
              {checksDone}/{checks.length}
            </Badge>
            <span className="text-content-secondary">{t('design.orchestrator.ready_ratio', { defaultValue: 'Mức sẵn sàng dữ liệu tổ chức thi công' })}</span>
          </div>
          <ul className="flex flex-col divide-y divide-border-light rounded border border-border-light">
            {checks.map((item) => (
              <li key={item.id} className="px-3 py-2">
                <label className="flex items-start gap-3">
                  <input type="checkbox" checked={!!checked[item.id]} onChange={() => toggleCheck(item.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{item.title}</span>
                    <span className="block text-xs text-content-secondary">{item.hint}</span>
                    <Link to={item.to} className="mt-1 inline-block text-xs text-oe-blue-text underline">
                      {t('design.orchestrator.open_lane', { defaultValue: 'Mở lane liên quan' })}
                    </Link>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      </Card>

      {(accessQ.isLoading || revisionsQ.isLoading) && <Skeleton className="h-52 w-full" />}
      {(accessQ.isError || revisionsQ.isError) && (
        <ErrorState
          title={t('design.orchestrator.load_failed', { defaultValue: 'Workspace data could not be loaded' })}
          hint={getErrorMessage(accessQ.error ?? revisionsQ.error)}
          onRetry={() => {
            void accessQ.refetch();
            void revisionsQ.refetch();
          }}
        />
      )}

      {!accessQ.isLoading && !revisionsQ.isLoading && !(accessQ.isError || revisionsQ.isError) && activeRevision ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <SchedulePanel
            projectId={projectId}
            revisionId={activeRevision.revision_id}
            canManage={canManage}
            locale={i18n.language}
          />
          <ProcurementPanel
            projectId={projectId}
            revisionId={activeRevision.revision_id}
            canManage={canManage}
            needsAccepted={activeRevision.status !== 'published'}
          />
        </div>
      ) : (
        !accessQ.isLoading &&
        !revisionsQ.isLoading && (
          <Card padding="none">
            <CardHeader
              className="px-4 py-4"
              title={t('design.orchestrator.no_revision', { defaultValue: 'Chưa có revision để tính impact schedule/procurement' })}
              subtitle={t('design.orchestrator.no_revision_hint', {
                defaultValue: 'Tạo hoặc accept revision trước, rồi workspace này sẽ tự hiện impact panel.',
              })}
            />
          </Card>
        )
      )}

      <WorkPackagesPanel projectId={projectId} canManage={canManage} selectedElementKeys={[]} />
    </div>
  );
}

function Lane({ title, items }: { title: string; items: Array<{ label: string; to: string }> }) {
  return (
    <section className="rounded border border-border-light p-3">
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
        <HardHat size={14} />
        {title}
      </h3>
      <ul className="space-y-1">
        {items.map((item) => (
          <li key={item.to}>
            <Link to={item.to} className="text-sm text-oe-blue-text underline">
              <span className="inline-flex items-center gap-1">
                <ClipboardCheck size={12} />
                {item.label}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

