import { isHostname } from '@sbg/contracts';
import { t } from '../shared/i18n.js';
import { applyI18n } from './common.js';

applyI18n();
const raw = new URLSearchParams(location.search).get('d') ?? '';
const domain = isHostname(raw) ? raw : t('blocked_unknown_domain');
const body = document.getElementById('body');
if (body) body.textContent = t('blocked_body', [domain]);
