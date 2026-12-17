/* Páginas administrativas: usuários e configurações. */

import { api, patch, put } from '../api.js';
import {
  confirmDialog,
  esc,
  fmtDate,
  fmtDateTime,
  formObject,
  icon,
  initials,
  openModal,
  setButtonLoading,
  timeAgo,
  toast,
} from '../ui.js';
import {
  ACTION_LABELS,
  isAdmin,
  state,
} from '../state.js';
import { ensureMeta, ensureSettings } from '../services.js';
import { openPasswordModal } from '../components.js';

const $ = (selector, root = document) => root.querySelector(selector);

/* ================================================================== */
/* Usuários                                                           */
/* ================================================================== */

const ROLE_LABEL = { admin: 'Administrador', user: 'Usuário' };

function statCard({ tone, iconName, value, label, foot }) {
  return `<article class="kpi ${tone}">
    <div class="kpi-top"><span class="kpi-icon">${icon(iconName)}</span></div>
    <div class="kpi-value">${esc(value)}</div>
    <div class="kpi-label">${esc(label)}</div>
    <div class="kpi-foot"><span class="dot"></span>${esc(foot)}</div>
  </article>`;
}

function statsHtml(items) {
  const admins = items.filter((user) => user.role === 'admin').length;
  const active = items.filter((user) => Boolean(user.active)).length;
  const inactive = items.length - active;
  return [
    statCard({ tone: 'tone-cyan', iconName: 'users', value: items.length, label: 'Contas cadastradas', foot: 'usuários no sistema' }),
    statCard({ tone: 'tone-violet', iconName: 'shield', value: admins, label: 'Administradores', foot: 'acesso irrestrito' }),
    statCard({ tone: 'tone-green', iconName: 'check', value: active, label: 'Contas ativas', foot: 'podem autenticar' }),
    statCard({ tone: 'tone-amber', iconName: 'lock', value: inactive, label: 'Contas suspensas', foot: 'acesso bloqueado' }),
  ].join('');
}

function userRow(user, items, meId) {
  const active = Boolean(user.active);
  const activeAdmins = items.filter((item) => item.role === 'admin' && item.active).length;
  const isSelf = user.id === meId;
  const lastAdmin = user.role === 'admin' && active && activeAdmins <= 1;
  const locked = isSelf || lastAdmin;
  const lockTitle = isSelf
    ? 'Você não pode desativar ou excluir a própria conta'
    : 'O sistema precisa de pelo menos um administrador ativo';

  return `<tr>
    <td>
      <div class="user-identity">
        <span class="avatar">${esc(initials(user.name))}</span>
        <div>
          <strong>${esc(user.name)}${isSelf ? ' <span class="tag tag-cyan" style="font-size:8px;padding:1px 5px;margin-left:4px">você</span>' : ''}</strong>
          <small>@${esc(user.username)}</small>
        </div>
      </div>
    </td>
    <td><span class="role-badge role-${esc(user.role)}">${icon(user.role === 'admin' ? 'shield' : 'user')}${esc(ROLE_LABEL[user.role] || user.role)}</span></td>
    <td>
      <span class="tag ${active ? 'tag-green' : 'tag-muted'}"><span class="tag-dot"></span>${active ? 'Ativa' : 'Suspensa'}</span>
      <div class="dim" style="font-size:9px;margin-top:4px">${user.last_login ? `acessou ${esc(timeAgo(user.last_login))}` : 'nunca acessou'}</div>
    </td>
    <td class="hide-sm">
      <div style="font-size:10.5px">${esc(fmtDate(user.created_at))}</div>
      <div class="dim" style="font-size:9px">criação</div>
    </td>
    <td class="hide-sm">
      <div style="font-size:10.5px">${user.last_login ? esc(fmtDateTime(user.last_login)) : '—'}</div>
      <div class="dim" style="font-size:9px">último acesso</div>
    </td>
    <td>
      <label class="switch" title="${locked ? esc(lockTitle) : active ? 'Desativar acesso' : 'Reativar acesso'}">
        <input type="checkbox" data-user-toggle="${user.id}" ${active ? 'checked' : ''} ${locked ? 'disabled' : ''} aria-label="${active ? 'Desativar' : 'Ativar'} ${esc(user.name)}">
      </label>
    </td>
    <td class="actions-cell">
      <div class="row-actions">
        <button class="icon-btn ghost" type="button" data-user-edit="${user.id}" title="Editar conta" aria-label="Editar ${esc(user.name)}">${icon('edit')}</button>
        <button class="icon-btn ghost" type="button" data-user-reset="${user.id}" title="Redefinir senha" aria-label="Redefinir senha de ${esc(user.name)}">${icon('key')}</button>
        <button class="icon-btn ghost danger" type="button" data-user-delete="${user.id}" title="${locked ? esc(lockTitle) : 'Excluir conta'}" aria-label="Excluir ${esc(user.name)}" ${locked ? 'disabled' : ''}>${icon('trash')}</button>
      </div>
    </td>
  </tr>`;
}

function usersTable(items, meId) {
  if (!items.length) {
    return `<div class="empty-state">
      <div class="empty-icon">${icon('users')}</div>
      <strong>Nenhuma conta cadastrada</strong>
      <p>Crie o primeiro usuário para liberar o acesso à central.</p>
    </div>`;
  }
  return `<table class="data">
    <thead>
      <tr>
        <th>Usuário</th>
        <th>Perfil</th>
        <th>Status</th>
        <th class="hide-sm">Criada em</th>
        <th class="hide-sm">Último acesso</th>
        <th>Ativo</th>
        <th aria-label="Ações"></th>
      </tr>
    </thead>
    <tbody>${items.map((user) => userRow(user, items, meId)).join('')}</tbody>
  </table>`;
}

async function reloadUsers(token) {
  const data = await api('/users');
  if (token !== state.viewToken) return;
  state.users = data.items || [];
  const tableRoot = document.getElementById('users-table-root');
  if (tableRoot) tableRoot.innerHTML = usersTable(state.users, state.me?.id);
  const stats = document.getElementById('users-stats');
  if (stats) stats.innerHTML = statsHtml(state.users);
  const meta = document.getElementById('users-meta');
  if (meta) meta.innerHTML = `<b>${state.users.length}</b> conta(s) · ${state.users.filter((user) => user.active).length} ativa(s)`;
}

function pageError(view, message, retryAttr) {
  view.innerHTML = `<div class="card"><div class="empty-state">
    <div class="empty-icon">${icon('alert')}</div>
    <strong>Falha ao carregar a página</strong>
    <p>${esc(message)}</p>
    <button class="btn btn-ghost" type="button" ${retryAttr}>${icon('refresh')} Tentar novamente</button>
  </div></div>`;
}

export async function renderUsers(token) {
  const view = document.getElementById('view');
  view.innerHTML = `<div class="loading-row"><span class="spinner"></span> Carregando contas e permissões...</div>`;

  let items = [];
  try {
    const data = await api('/users');
    items = data.items || [];
  } catch (error) {
    if (token !== state.viewToken) return;
    pageError(view, error.message, 'data-retry-users');
    $('#view [data-retry-users]')?.addEventListener('click', () => renderUsers(state.viewToken));
    return;
  }
  if (token !== state.viewToken) return;

  state.users = items;
  view.innerHTML = `
    <div id="users-page">
      <div class="page-top">
        <div>
          <h1>Usuários e acessos</h1>
          <p>Controle quem entra na central, qual perfil cada pessoa possui e quando a conta foi usada pela última vez.</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" type="button" data-user-new>${icon('plus')} Novo usuário</button>
        </div>
      </div>

      <div class="kpi-grid" id="users-stats" style="grid-template-columns:repeat(4,minmax(0,1fr))">
        ${statsHtml(items)}
      </div>

      <div class="results-meta">
        <span id="users-meta"><b>${items.length}</b> conta(s) · ${items.filter((user) => user.active).length} ativa(s)</span>
        <span>Administradores têm acesso total; usuários operam o inventário e a descoberta.</span>
      </div>

      <div class="table-wrap" id="users-table-root">${usersTable(items, state.me?.id)}</div>
    </div>`;

  const page = document.getElementById('users-page');
  if (!page) return;

  page.addEventListener('click', async (event) => {
    const target = event.target;
    if (target.closest('[data-user-new]')) {
      openUserModal(null, token);
      return;
    }
    const edit = target.closest('[data-user-edit]');
    if (edit) {
      const user = state.users.find((item) => item.id === Number(edit.dataset.userEdit));
      if (user) openUserModal(user, token);
      return;
    }
    const reset = target.closest('[data-user-reset]');
    if (reset) {
      const user = state.users.find((item) => item.id === Number(reset.dataset.userReset));
      if (user) openResetPasswordModal(user);
      return;
    }
    const remove = target.closest('[data-user-delete]');
    if (remove && !remove.disabled) {
      const user = state.users.find((item) => item.id === Number(remove.dataset.userDelete));
      if (user) await deleteUser(user, token);
    }
  });

  page.addEventListener('change', async (event) => {
    const toggle = event.target.closest('[data-user-toggle]');
    if (!toggle) return;
    const user = state.users.find((item) => item.id === Number(toggle.dataset.userToggle));
    if (!user) return;
    const desired = toggle.checked;
    toggle.disabled = true;
    try {
      await patch(`/users/${user.id}`, { active: desired });
      toast('success', desired ? 'Conta reativada' : 'Conta suspensa', `${user.name} ${desired ? 'pode acessar o sistema novamente.' : 'teve o acesso bloqueado.'}`);
      await reloadUsers(token);
    } catch (error) {
      toggle.checked = !desired;
      toast('error', 'Não foi possível alterar a conta', error.message);
    } finally {
      toggle.disabled = false;
    }
  });
}

function openUserModal(user, token) {
  const isEdit = Boolean(user?.id);
  const isSelf = isEdit && user.id === state.me?.id;
  const body = `
    <form id="user-form" class="form-grid" autocomplete="off" novalidate>
      <div id="user-form-error" class="form-error span-2" role="alert" hidden></div>

      <div class="form-section">${icon('user')} Identificação</div>
      <label class="field"><span>Nome completo</span>
        <input name="name" value="${esc(user?.name || '')}" placeholder="Maria Souza" maxlength="120" required>
      </label>
      <label class="field"><span>Nome de usuário</span>
        <input name="username" value="${esc(user?.username || '')}" placeholder="maria.souza" maxlength="32" ${isEdit ? 'disabled' : 'required'} autocomplete="off">
      </label>

      <div class="form-section">${icon('shield')} Permissões</div>
      <label class="field"><span>Perfil de acesso</span>
        <select name="role" ${isSelf ? 'disabled' : ''}>
          <option value="user"${user?.role === 'user' || !isEdit ? ' selected' : ''}>Usuário — operação e inventário</option>
          <option value="admin"${user?.role === 'admin' ? ' selected' : ''}>Administrador — acesso total</option>
        </select>
      </label>
      <label class="field"><span>${isEdit ? 'Nova senha (opcional)' : 'Senha inicial'}</span>
        <input name="password" type="password" placeholder="${isEdit ? 'Deixe em branco para manter' : 'Mínimo 6 caracteres'}" autocomplete="new-password" ${isEdit ? '' : 'required'}>
      </label>

      ${isEdit ? `<label class="checkbox span-2">
        <input type="checkbox" name="active" ${user.active ? 'checked' : ''} ${isSelf ? 'disabled' : ''}>
        Conta ativa — permite autenticação no sistema
      </label>` : ''}

      <p class="form-hint">${isEdit
        ? 'Usuários administradores podem excluir ativos, gerenciar contas e alterar configurações.'
        : 'A senha pode ser trocada pela própria pessoa em Configurações, após o primeiro acesso.'}</p>
    </form>`;

  openModal({
    title: isEdit ? 'Editar usuário' : 'Novo usuário',
    subtitle: isEdit ? `@${user.username} · atualize dados e permissões` : 'Crie uma conta de acesso para a equipe',
    icon: isEdit ? 'edit' : 'users',
    size: 'sm',
    body,
    footer: `
      <span class="foot-info">${isEdit ? 'As alterações são registradas na auditoria.' : 'A conta é criada ativa.'}</span>
      <button class="btn btn-ghost" type="button" data-cancel>Cancelar</button>
      <button class="btn btn-primary" type="submit" form="user-form" data-save>${icon(isEdit ? 'check' : 'plus')} ${isEdit ? 'Salvar alterações' : 'Criar usuário'}</button>`,
    onMount(el, close) {
      const form = $('#user-form', el);
      const errorBox = $('#user-form-error', el);
      const save = $('[data-save]', el);
      $('[data-cancel]', el).addEventListener('click', close);

      const fail = (message) => {
        errorBox.textContent = message;
        errorBox.hidden = false;
        errorBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      };

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        errorBox.hidden = true;
        const data = formObject(form);
        const activeBox = form.querySelector('[name="active"]');

        if (!data.name || data.name.trim().length < 2) {
          fail('Informe o nome completo do usuário.');
          return;
        }
        if (!isEdit && !/^[a-z0-9][a-z0-9._-]{2,31}$/i.test((data.username || '').trim())) {
          fail('O usuário deve ter 3–32 caracteres: letras, números, ponto, hífen ou sublinhado.');
          return;
        }
        if (!isEdit && (!data.password || data.password.length < 6)) {
          fail('A senha inicial deve ter ao menos 6 caracteres.');
          return;
        }
        if (isEdit && data.password && data.password.length < 6) {
          fail('A nova senha deve ter ao menos 6 caracteres.');
          return;
        }

        const payload = {
          name: data.name.trim(),
          role: data.role || user?.role || 'user',
        };
        if (data.password) payload.password = data.password;
        if (isEdit && activeBox) payload.active = activeBox.checked;

        try {
          setButtonLoading(save, true, 'Salvando...');
          if (isEdit) {
            await patch(`/users/${user.id}`, payload);
          } else {
            await api('/users', {
              method: 'POST',
              body: { ...payload, username: data.username.trim(), password: data.password },
            });
          }
          close();
          toast('success', isEdit ? 'Usuário atualizado' : 'Usuário criado', isEdit ? 'Os dados da conta foram salvos.' : `${payload.name} já pode acessar o sistema.`);
          await reloadUsers(token);
        } catch (error) {
          setButtonLoading(save, false);
          fail(error.message || 'Não foi possível salvar o usuário.');
        }
      });
    },
  });
}

function openResetPasswordModal(user) {
  const body = `
    <div class="about-list" style="margin-bottom:18px">
      <div class="about-row"><span>Conta</span><b>${esc(user.name)}</b></div>
      <div class="about-row"><span>Usuário</span><b>@${esc(user.username)}</b></div>
      <div class="about-row"><span>Perfil</span><b>${esc(ROLE_LABEL[user.role] || user.role)}</b></div>
    </div>
    <form id="reset-password-form" class="form-grid" autocomplete="off" novalidate>
      <div id="reset-password-error" class="form-error span-2" role="alert" hidden></div>
      <label class="field"><span>Nova senha</span>
        <input name="new_password" type="password" placeholder="Mínimo 6 caracteres" autocomplete="new-password" required>
      </label>
      <label class="field"><span>Confirmar nova senha</span>
        <input name="confirm_password" type="password" placeholder="Repita a nova senha" autocomplete="new-password" required>
      </label>
      <p class="form-hint">A pessoa deverá usar a nova senha no próximo acesso. A ação fica registrada na auditoria.</p>
    </form>`;

  openModal({
    title: 'Redefinir senha',
    subtitle: `Defina uma nova senha para @${user.username}`,
    icon: 'key',
    size: 'sm',
    body,
    footer: `
      <button class="btn btn-ghost" type="button" data-cancel>Cancelar</button>
      <button class="btn btn-primary" type="submit" form="reset-password-form" data-save>${icon('key')} Redefinir senha</button>`,
    onMount(el, close) {
      const form = $('#reset-password-form', el);
      const errorBox = $('#reset-password-error', el);
      const save = $('[data-save]', el);
      $('[data-cancel]', el).addEventListener('click', close);

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        errorBox.hidden = true;
        const data = formObject(form);
        if (!data.new_password || data.new_password.length < 6) {
          errorBox.textContent = 'A nova senha deve ter ao menos 6 caracteres.';
          errorBox.hidden = false;
          return;
        }
        if (data.new_password !== data.confirm_password) {
          errorBox.textContent = 'A confirmação não confere com a nova senha.';
          errorBox.hidden = false;
          return;
        }
        try {
          setButtonLoading(save, true, 'Redefinindo...');
          await patch(`/users/${user.id}`, { password: data.new_password });
          close();
          toast('success', 'Senha redefinida', `A nova senha de @${user.username} já está valendo.`);
        } catch (error) {
          setButtonLoading(save, false);
          errorBox.textContent = error.message || 'Não foi possível redefinir a senha.';
          errorBox.hidden = false;
        }
      });
    },
  });
}

async function deleteUser(user, token) {
  const confirmed = await confirmDialog({
    title: 'Excluir conta de usuário?',
    message: `A conta de “${user.name}” (@${user.username}) será removida permanentemente.`,
    detail: 'O histórico de auditoria é preservado, mas o acesso ao sistema será revogado imediatamente.',
    confirmLabel: 'Excluir conta',
    danger: true,
    icon: 'trash',
  });
  if (!confirmed) return;
  try {
    await api(`/users/${user.id}`, { method: 'DELETE' });
    toast('success', 'Conta excluída', `${user.name} não possui mais acesso ao SENTINELA.`);
    await reloadUsers(token);
  } catch (error) {
    toast('error', 'Não foi possível excluir', error.message);
  }
}

/* ================================================================== */
/* Configurações                                                      */
/* ================================================================== */

function aboutRows(settings) {
  const auto = Number(settings.auto_scan_minutes || 0);
  return [
    ['Empresa', settings.company_name || state.company.name],
    ['Unidade', settings.unit_name || state.company.unit],
    ['Versão do sistema', `SENTINELA ${state.version}`],
    ['Range padrão', settings.default_cidr || 'não definido'],
    ['Gateway', settings.gateway || 'não definido'],
    ['Varredura automática', auto > 0 ? `a cada ${auto} minuto(s)` : 'desativada'],
    ['Setores cadastrados', String((settings.sectors || []).length)],
    ['Desenvolvido por', 'InforSegNetwork'],
    ['CNPJ', '27.065.914/0001-97'],
    ['Desenvolvedor sênior', 'Antônio Alberto Sena dos Santos'],
  ];
}

function aboutCard(settings) {
  return `<section class="card settings-card">
    <div class="card-head">
      <div class="card-title">${icon('info')} Sobre o ambiente</div>
      <span class="card-sub">${esc(state.me?.role === 'admin' ? 'administrador' : 'usuário')}</span>
    </div>
    <div class="card-body">
      <div class="about-list">
        ${aboutRows(settings).map(([label, value]) => `<div class="about-row"><span>${esc(label)}</span><b>${esc(value)}</b></div>`).join('')}
        <div class="about-row"><span>Sessão atual</span><b>@${esc(state.me?.username || '')} · segura</b></div>
      </div>
      <div class="about-contact">${icon('mail')}<a href="mailto:inforsegnetwork@gmail.com">inforsegnetwork@gmail.com</a></div>
      <p class="form-hint" style="margin:12px 0 0">SENTINELA · Rede &amp; Ativos para SuperMercado Dona Novinha, Itacoatiara/AM. Desenvolvido pela InforSegNetwork.</p>
    </div>
  </section>`;
}

function securityCard() {
  return `<section class="card settings-card">
    <div class="card-head">
      <div class="card-title">${icon('lock')} Segurança da conta</div>
      <span class="tag tag-green"><span class="tag-dot"></span>protegida</span>
    </div>
    <div class="card-body">
      <p class="dim" style="font-size:11px;line-height:1.65;margin-bottom:14px">
        Sua sessão usa cookie HttpOnly assinado e expira automaticamente. Altere a senha sempre que necessário.
      </p>
      <button class="btn btn-ghost btn-block" type="button" data-password>${icon('key')} Alterar minha senha</button>
      <div class="secret-note" style="margin-top:14px">
        ${icon('alert')}
        <span>Se esta instalação ainda usa as credenciais de demonstração, troque as senhas de todos os perfis agora.</span>
      </div>
    </div>
  </section>`;
}

function backupCard() {
  return `<section class="card settings-card" id="backup-card">
    <div class="card-head">
      <div class="card-title">${icon('database')} Backup do sistema</div>
      <span class="card-sub">somente administradores</span>
    </div>
    <div class="card-body">
      <p class="dim" style="font-size:11px;line-height:1.65;margin-bottom:14px">
        Baixe uma cópia completa do banco de dados e dos anexos dos chamados. Guarde o arquivo em local
        seguro, de preferência fora deste computador. A chave de sessão não é incluída, por segurança.
      </p>
      <div class="backup-actions">
        <button class="btn btn-primary" type="button" data-backup-download>${icon('download')} Baixar backup</button>
        <button class="btn btn-ghost" type="button" data-backup-import>${icon('refresh')} Importar backup</button>
      </div>
      <input type="file" accept=".zip,.db,application/zip,application/vnd.sqlite3" data-backup-file hidden>
      <div class="secret-note" style="margin-top:14px">
        ${icon('alert')}
        <span>A importação substitui <strong>todos</strong> os dados atuais. Antes de restaurar, o sistema
        guarda uma cópia automática do estado anterior em <code>data/backups/</code>.</span>
      </div>
    </div>
  </section>`;
}

async function downloadBackup(button) {
  setButtonLoading(button, true, 'Gerando backup...');
  try {
    const response = await fetch('/api/backup/export', { credentials: 'same-origin' });
    if (response.status === 401) {
      window.dispatchEvent(new CustomEvent('sentinela:unauthorized'));
      throw new Error('Sessão expirada. Entre novamente.');
    }
    if (!response.ok) {
      let message = `Erro ${response.status} ao gerar o backup.`;
      try {
        const data = await response.json();
        if (data?.detail) message = data.detail;
      } catch { /* resposta sem JSON */ }
      throw new Error(message);
    }

    const blob = await response.blob();
    const disposition = response.headers.get('Content-Disposition') || '';
    const match = /filename="?([^";]+)"?/i.exec(disposition);
    const filename = match ? match[1] : 'sentinela-backup.zip';
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('success', 'Backup gerado', 'O arquivo foi salvo no seu computador.');
  } catch (error) {
    toast('error', 'Não foi possível gerar o backup', error.message);
  } finally {
    setButtonLoading(button, false);
  }
}

async function importBackup(file, button) {
  const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
  const confirmed = await confirmDialog({
    title: 'Importar backup?',
    message: `O conteúdo de "${file.name}" (${sizeMb} MB) vai substituir todos os dados atuais: ativos, chamados, compras, fornecedores, usuários e configurações.`,
    detail: 'Uma cópia do estado atual é criada automaticamente em data/backups/ antes da restauração.',
    confirmLabel: 'Importar e substituir',
    danger: true,
  });
  if (!confirmed) return;

  setButtonLoading(button, true, 'Importando...');
  try {
    const response = await fetch('/api/backup/import', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/zip' },
      body: file,
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      window.dispatchEvent(new CustomEvent('sentinela:unauthorized'));
      throw new Error('Sessão expirada. Entre novamente.');
    }
    if (!response.ok) {
      throw new Error(data?.detail || `Erro ${response.status} ao importar o backup.`);
    }
    const counts = data.counts || {};
    toast(
      'success',
      'Backup restaurado',
      `${counts.assets ?? 0} ativos, ${counts.tickets ?? 0} chamados e ${counts.users ?? 0} usuários. Recarregando...`,
      6000,
    );
    setTimeout(() => window.location.reload(), 2200);
  } catch (error) {
    setButtonLoading(button, false);
    toast('error', 'Não foi possível importar', error.message, 6000);
  }
}

function auditCard(entries) {
  return `<section class="card settings-card">
    <div class="card-head">
      <div class="card-title">${icon('activity')} Trilha de auditoria</div>
      <span class="tag tag-muted">${entries.length}</span>
    </div>
    <div class="card-body flush">
      ${entries.length ? `<div class="audit-list">
        ${entries.map((entry) => `
          <div class="audit-row">
            <div style="min-width:0;flex:1">
              <strong>${esc(entry.username || 'sistema')} · ${esc(ACTION_LABELS[entry.action] || entry.action)}</strong>
              <small>${esc([entry.target, entry.details].filter(Boolean).join(' — ') || 'Sem detalhes adicionais')}</small>
            </div>
            <span class="when" title="${esc(fmtDateTime(entry.created_at))}">${esc(timeAgo(entry.created_at))}</span>
          </div>`).join('')}
      </div>` : `<div class="empty-state" style="min-height:210px">
        <div class="empty-icon">${icon('activity')}</div>
        <strong>Nenhum evento registrado</strong>
        <p>As ações administrativas aparecerão aqui.</p>
      </div>`}
    </div>
  </section>`;
}

function sectorChipsHtml(sectors, editable) {
  if (!sectors.length) {
    return `<p class="dim" style="font-size:10.5px">Nenhum setor configurado. Os setores também são criados ao cadastrar ativos.</p>`;
  }
  return sectors.map((sector) => `<span class="sector-chip">
    ${esc(sector)}
    ${editable ? `<button type="button" data-sector-remove="${esc(sector)}" aria-label="Remover ${esc(sector)}">${icon('close')}</button>` : ''}
  </span>`).join('');
}

function productTypeChipsHtml(types, editable) {
  if (!types.length) {
    return `<p class="dim" style="font-size:10.5px">Nenhum tipo configurado. O operador ainda pode digitar tipos livres no cadastro do fornecedor.</p>`;
  }
  return types.map((type) => `<span class="sector-chip">
    ${esc(type)}
    ${editable ? `<button type="button" data-product-type-remove="${esc(type)}" aria-label="Remover ${esc(type)}">${icon('close')}</button>` : ''}
  </span>`).join('');
}

function settingsForm(settings, sectors, productTypes) {
  return `<section class="card settings-card">
    <div class="card-head">
      <div class="card-title">${icon('settings')} Parâmetros do sistema</div>
      <span class="card-sub">somente administradores</span>
    </div>
    <div class="card-body">
      <form id="settings-form" class="form-grid" autocomplete="off" novalidate>
        <div id="settings-error" class="form-error span-2" role="alert" hidden></div>

        <div class="form-section">${icon('shield')} Identidade da organização</div>
        <label class="field"><span>Nome da empresa</span>
          <input name="company_name" value="${esc(settings.company_name || '')}" maxlength="120" placeholder="SuperMercado Dona Novinha">
        </label>
        <label class="field"><span>Unidade / localização</span>
          <input name="unit_name" value="${esc(settings.unit_name || '')}" maxlength="120" placeholder="Itacoatiara · Amazonas">
        </label>

        <div class="form-section">${icon('globe')} Rede e descoberta</div>
        <label class="field"><span>Range padrão (CIDR)</span>
          <input name="default_cidr" value="${esc(settings.default_cidr || '')}" placeholder="192.168.0.0/24" spellcheck="false">
        </label>
        <label class="field"><span>Gateway da rede</span>
          <input name="gateway" value="${esc(settings.gateway || '')}" placeholder="192.168.0.1" inputmode="decimal">
        </label>
        <label class="field"><span>Varredura automática (minutos)</span>
          <input name="auto_scan_minutes" type="number" min="0" max="1440" step="1" value="${esc(settings.auto_scan_minutes ?? 0)}">
        </label>

        <div class="form-section">${icon('pin')} Setores da loja</div>
        <div class="span-2">
          <div class="sector-chips" id="sector-chips">${sectorChipsHtml(sectors, true)}</div>
          <div class="sector-add">
            <input id="sector-input" placeholder="Ex.: Frente de Loja, Depósito, CFTV..." maxlength="80" aria-label="Novo setor">
            <button class="btn btn-ghost" type="button" data-sector-add>${icon('plus')} Adicionar</button>
          </div>
          <p class="form-hint" style="margin:8px 0 0">Use 0 minutos para desativar a varredura automática. Salve para aplicar as alterações.</p>
        </div>

        <div class="form-section">${icon('tag')} Tipos de produto e serviço</div>
        <div class="span-2">
          <div class="sector-chips" id="product-type-chips">${productTypeChipsHtml(productTypes, true)}</div>
          <div class="sector-add">
            <input id="product-type-input" placeholder="Ex.: Notebooks, Licenças, CFTV..." maxlength="60" aria-label="Novo tipo de produto ou serviço">
            <button class="btn btn-ghost" type="button" data-product-type-add>${icon('plus')} Adicionar</button>
          </div>
          <p class="form-hint" style="margin:8px 0 0">Sugestões usadas no cadastro de fornecedores. O operador também pode digitar tipos livres.</p>
        </div>

        <div class="span-2" style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px">
          <button class="btn btn-primary" type="submit" data-save>${icon('check')} Salvar configurações</button>
        </div>
      </form>
    </div>
  </section>`;
}

function readOnlySettings(settings, sectors, productTypes) {
  return `<section class="card settings-card">
    <div class="card-head">
      <div class="card-title">${icon('settings')} Parâmetros do sistema</div>
      <span class="tag tag-muted">somente leitura</span>
    </div>
    <div class="card-body">
      <div class="about-list">
        ${aboutRows(settings).map(([label, value]) => `<div class="about-row"><span>${esc(label)}</span><b>${esc(value)}</b></div>`).join('')}
      </div>
      <div class="section-label" style="margin:20px 0 10px">Setores cadastrados</div>
      <div class="sector-chips">${sectorChipsHtml(sectors, false)}</div>
      <div class="section-label" style="margin:20px 0 10px">Tipos de produto e serviço</div>
      <div class="sector-chips">${productTypeChipsHtml(productTypes, false)}</div>
      <div class="secret-note" style="margin-top:18px">
        ${icon('info')}
        <span>Somente administradores podem alterar os parâmetros da rede, os setores, os tipos de produto e a varredura automática.</span>
      </div>
    </div>
  </section>`;
}

export async function renderSettings(token) {
  const view = document.getElementById('view');
  view.innerHTML = `<div class="loading-row"><span class="spinner"></span> Carregando configurações do sistema...</div>`;

  let settings;
  try {
    settings = await ensureSettings(true);
  } catch (error) {
    if (token !== state.viewToken) return;
    pageError(view, error.message, 'data-retry-settings');
    $('#view [data-retry-settings]')?.addEventListener('click', () => renderSettings(state.viewToken));
    return;
  }
  if (token !== state.viewToken) return;

  const admin = isAdmin();
  let audit = [];
  if (admin) {
    try {
      const data = await api('/audit?limit=80');
      audit = data.items || [];
      state.audit = audit;
    } catch {
      audit = [];
    }
  }
  if (token !== state.viewToken) return;

  const sectors = [...(settings.sectors || [])];
  const productTypes = [...(settings.product_types || [])];

  view.innerHTML = `
    <div id="settings-page">
      <div class="page-top">
        <div>
          <h1>Configurações</h1>
          <p>Identidade da organização, parâmetros da rede, setores, segurança e backup em um só lugar.</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-ghost" type="button" data-password>${icon('key')} Alterar minha senha</button>
        </div>
      </div>

      <div class="settings-grid">
        <div class="stack">
          ${admin ? settingsForm(settings, sectors, productTypes) : readOnlySettings(settings, sectors, productTypes)}
        </div>

        <div class="stack">
          ${aboutCard(settings)}
          ${securityCard()}
          ${admin ? backupCard() : ''}
          ${admin ? auditCard(audit) : ''}
        </div>
      </div>
    </div>`;

  const page = document.getElementById('settings-page');
  if (!page) return;

  page.addEventListener('click', async (event) => {
    const target = event.target;
    if (target.closest('[data-password]')) {
      openPasswordModal();
      return;
    }
    if (!admin) return;

    if (target.closest('[data-backup-download]')) {
      downloadBackup(target.closest('[data-backup-download]'));
      return;
    }

    if (target.closest('[data-backup-import]')) {
      $('#backup-card [data-backup-file]')?.click();
      return;
    }

    if (target.closest('[data-sector-add]')) {
      const input = $('#sector-input');
      const value = (input?.value || '').trim();
      if (!value) {
        input?.focus();
        return;
      }
      if (sectors.some((sector) => sector.toLowerCase() === value.toLowerCase())) {
        toast('warn', 'Setor já existe', 'Use outro nome para o setor.');
        input?.focus();
        return;
      }
      sectors.push(value.slice(0, 80));
      if (input) input.value = '';
      const chips = $('#sector-chips');
      if (chips) chips.innerHTML = sectorChipsHtml(sectors, true);
      input?.focus();
      return;
    }

    if (target.closest('[data-product-type-add]')) {
      const input = $('#product-type-input');
      const value = (input?.value || '').trim();
      if (!value) {
        input?.focus();
        return;
      }
      if (productTypes.length >= 40) {
        toast('warn', 'Limite atingido', 'Remova um tipo antes de adicionar outro.');
        return;
      }
      if (productTypes.some((type) => type.toLowerCase() === value.toLowerCase())) {
        toast('warn', 'Tipo já existe', 'Use outro nome para o tipo de produto ou serviço.');
        input?.focus();
        return;
      }
      productTypes.push(value.slice(0, 60));
      if (input) input.value = '';
      const chips = $('#product-type-chips');
      if (chips) chips.innerHTML = productTypeChipsHtml(productTypes, true);
      input?.focus();
      return;
    }

    const remove = target.closest('[data-sector-remove]');
    if (remove) {
      const value = remove.dataset.sectorRemove;
      const index = sectors.indexOf(value);
      if (index >= 0) sectors.splice(index, 1);
      const chips = $('#sector-chips');
      if (chips) chips.innerHTML = sectorChipsHtml(sectors, true);
      return;
    }

    const removeType = target.closest('[data-product-type-remove]');
    if (removeType) {
      const value = removeType.dataset.productTypeRemove;
      const index = productTypes.indexOf(value);
      if (index >= 0) productTypes.splice(index, 1);
      const chips = $('#product-type-chips');
      if (chips) chips.innerHTML = productTypeChipsHtml(productTypes, true);
    }
  });

  if (!admin) return;

  const form = $('#settings-form');
  const input = $('#sector-input');
  input?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    $('[data-sector-add]', page)?.click();
  });

  const typeInput = $('#product-type-input');
  typeInput?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    $('[data-product-type-add]', page)?.click();
  });

  const backupFile = $('#backup-card [data-backup-file]');
  backupFile?.addEventListener('change', async () => {
    const file = backupFile.files?.[0];
    backupFile.value = '';
    if (!file) return;
    await importBackup(file, $('[data-backup-import]', page));
  });

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const errorBox = $('#settings-error');
    const save = $('[data-save]', page);
    if (errorBox) errorBox.hidden = true;

    const data = formObject(form);
    const payload = {
      company_name: data.company_name || '',
      unit_name: data.unit_name || '',
      default_cidr: data.default_cidr || '',
      gateway: data.gateway || '',
      auto_scan_minutes: Number(data.auto_scan_minutes || 0),
      sectors,
      product_types: productTypes,
    };

    if (!payload.default_cidr) {
      if (errorBox) {
        errorBox.textContent = 'Informe o range padrão da rede. Exemplo: 192.168.0.0/24.';
        errorBox.hidden = false;
      }
      return;
    }
    if (!/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(payload.default_cidr)) {
      if (errorBox) {
        errorBox.textContent = 'Range inválido. Use o formato 192.168.0.0/24.';
        errorBox.hidden = false;
      }
      return;
    }
    if (payload.gateway && !/^(\d{1,3}\.){3}\d{1,3}$/.test(payload.gateway)) {
      if (errorBox) {
        errorBox.textContent = 'Gateway inválido. Use o formato 192.168.0.1.';
        errorBox.hidden = false;
      }
      return;
    }

    try {
      setButtonLoading(save, true, 'Salvando...');
      const result = await put('/settings', payload);
      state.settings = result.settings || { ...settings, ...payload };
      state.company = {
        name: state.settings.company_name || state.company.name,
        unit: state.settings.unit_name || state.company.unit,
      };
      window.dispatchEvent(new CustomEvent('sentinela:settings-changed', { detail: state.settings }));
      await ensureMeta(true);
      toast('success', 'Configurações salvas', 'Os parâmetros da rede e da organização foram atualizados.');
      await renderSettings(token);
    } catch (error) {
      setButtonLoading(save, false);
      if (errorBox) {
        errorBox.textContent = error.message || 'Não foi possível salvar as configurações.';
        errorBox.hidden = false;
      }
    }
  });
}
