import { isHostname } from '@sbg/contracts';
import { t } from '../shared/i18n.js';
import { applyI18n } from './common.js';

applyI18n();
const params = new URLSearchParams(location.search);
const raw = params.get('d') ?? '';
const domain = isHostname(raw) ? raw : t('blocked_unknown_domain');
// ADR-0020: an AiTM proxy gets its own explanation; any other reason value is ignored.
const reason = params.get('r');
const aitm = reason === 'aitm_microsoft' || reason === 'aitm_google' ? reason : undefined;
const title = document.getElementById('title');
if (title && aitm) title.textContent = t('aitm_title');
const body = document.getElementById('body');
if (body) body.textContent = aitm ? t(`${aitm.replace('aitm_', 'aitm_body_')}`, [domain]) : t('blocked_body', [domain]);
