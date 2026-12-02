// Shadow AI report (S4-03): every role (`reports:read`), counts per tool and user count, no content.
// KVKK evidence pack (ADR-0012): owner and admin only (`compliance:read`); it names the admins who
// changed the policy. Both stop when the plan is expired;
// each download is written to the audit log. Tenant from the session; RLS applies.
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import { z } from 'zod';
import { requireAdmin, requirePermission, requireWritablePlan } from '../auth/console-session.js';
import type { ConsoleStore } from '../db/console-store.js';
import { sendError } from '../lib/errors.js';
import type { RateLimiter } from '../lib/rate-limit.js';
import { reportBlocks, rt } from '../report/blocks.js';
import { complianceBlocks } from '../compliance/blocks.js';
import { DEFAULT_COMPLIANCE_DAYS, buildCompliance } from '../compliance/model.js';
import { buildReport, resolveRange } from '../report/model.js';
import { renderPdf, type ReportFonts } from '../report/pdf.js';

export interface ReportDeps {
  store: ConsoleStore;
  sessionAuth: preHandlerAsyncHookHandler;
  /** Per-admin limit: PDF rendering is the most expensive console request. */
  limiter: RateLimiter;
  fonts: ReportFonts;
  now: () => number;
}

const ReportQuery = z
  .object({
    from: z.string().max(10).optional(),
    to: z.string().max(10).optional(),
    lang: z.enum(['tr', 'en']).default('tr'),
  })
  .strict();

export function registerConsoleReports(app: FastifyInstance, deps: ReportDeps): void {
  // ADR-0014: report downloads stop when the plan is expired past its grace period.
  const writablePlan = requireWritablePlan(deps.store);
  app.get(
    '/api/v1/console/reports/shadow-ai.pdf',
    { preHandler: [deps.sessionAuth, requirePermission('reports:read'), writablePlan] },
    async (request, reply) => {
      const admin = requireAdmin(request);
      const q = ReportQuery.safeParse(request.query);
      const range = q.success ? resolveRange(q.data, deps.now()) : null;
      if (!q.success || range === null) return sendError(request, reply, 400, 'invalid_request');
      const limit = deps.limiter.hit(admin.adminId);
      if (!limit.allowed) {
        reply.header('retry-after', String(limit.retryAfterSec));
        return sendError(request, reply, 429, 'rate_limited');
      }
      const { lang } = q.data;
      const raw = await deps.store.reportData(admin.tenantId, range);
      const model = buildReport(raw, range, new Date(deps.now()));
      const pdf = await renderPdf(reportBlocks(model, lang), {
        fonts: deps.fonts,
        title: rt(lang, 'report_title'),
        author: rt(lang, 'report_brand'),
        footer: (p, n) => `${rt(lang, 'report_brand')} · ${rt(lang, 'report_title')} · ${rt(lang, 'report_page', p, n)}`,
        creationDate: model.generatedAt,
      });
      await deps.store.audit(admin.tenantId, `admin:${admin.adminId}`, 'report.download', `shadow-ai:${range.from}..${range.to}`);
      const name = `${lang === 'tr' ? 'golge-ai-raporu' : 'shadow-ai-report'}_${range.from}_${range.to}.pdf`;
      return reply
        .header('content-type', 'application/pdf')
        .header('content-disposition', `attachment; filename="${name}"`)
        .header('cache-control', 'no-store')
        .send(pdf);
    },
  );

  // KVKK evidence pack (ADR-0012): owner and admin only (it names the admins who changed the policy).
  app.get(
    '/api/v1/console/reports/kvkk.pdf',
    { preHandler: [deps.sessionAuth, requirePermission('compliance:read'), writablePlan] },
    async (request, reply) => {
      const admin = requireAdmin(request);
      const q = ReportQuery.safeParse(request.query);
      const range = q.success ? resolveRange(q.data, deps.now(), DEFAULT_COMPLIANCE_DAYS) : null;
      if (!q.success || range === null) return sendError(request, reply, 400, 'invalid_request');
      const limit = deps.limiter.hit(admin.adminId);
      if (!limit.allowed) {
        reply.header('retry-after', String(limit.retryAfterSec));
        return sendError(request, reply, 429, 'rate_limited');
      }
      const { lang } = q.data;
      const raw = await deps.store.complianceData(admin.tenantId, range);
      const model = buildCompliance(raw, range, new Date(deps.now()));
      const pdf = await renderPdf(complianceBlocks(model, lang), {
        fonts: deps.fonts,
        title: rt(lang, 'kvkk_title'),
        author: rt(lang, 'report_brand'),
        footer: (p, n) => `${rt(lang, 'report_brand')} · ${rt(lang, 'kvkk_title')} · ${rt(lang, 'report_page', p, n)}`,
        creationDate: model.generatedAt,
      });
      await deps.store.audit(admin.tenantId, `admin:${admin.adminId}`, 'report.download', `kvkk:${range.from}..${range.to}`);
      const name = `${lang === 'tr' ? 'kvkk-kanit-paketi' : 'kvkk-evidence-pack'}_${range.from}_${range.to}.pdf`;
      return reply
        .header('content-type', 'application/pdf')
        .header('content-disposition', `attachment; filename="${name}"`)
        .header('cache-control', 'no-store')
        .send(pdf);
    },
  );
}
