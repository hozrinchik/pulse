const SUPABASE_URL = 'https://black-blood-proxy.v0856685.workers.dev';
const SUPABASE_KEY = 'sb_publishable_Z9g2JTqNzPPnQQYjB5yC5g_c6JQpgPA';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

let currentUser = null;
let activeRecipient = null;
let usersMap = {};

const authScreen = document.getElementById('authScreen');
const chatScreen = document.getElementById('chatScreen');
const authMsg = document.getElementById('authMsg');

document.getElementById('registerBtn').addEventListener('click', async () => {
  const email = document.getElementById('emailInput').value.trim();
  const password = document.getElementById('passwordInput').value.trim();
  const username = document.getElementById('usernameInput').value.trim();
  if (!username) {
    authMsg.textContent = 'Введи никнейм';
    return;
  }
  const { data, error } = await sb.auth.signUp({ email, password });
  if (error) {
    authMsg.textContent = error.message;
    return;
  }
  if (data.user) {
    await sb.from('profiles').upsert({ id: data.user.id, username });
    initApp(data.user);
  }
});

document.getElementById('loginBtn').addEventListener('click', async () => {
  const email = document.getElementById('emailInput').value.trim();
  const password = document.getElementById('passwordInput').value.trim();
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) {
    authMsg.textContent = error.message;
    return;
  }
  initApp(data.user);
});

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await sb.auth.signOut();
  location.reload();
});

async function initApp(user) {
  currentUser = user;
  authScreen.classList.add('hidden');
  chatScreen.classList.remove('hidden');

  const { data: existingProfile } = await sb.from('profiles').select('*').eq('id', currentUser.id).single();
  if (!existingProfile) {
    const fallbackName = currentUser.email.split('@')[0];
    await sb.from('profiles').insert({ id: currentUser.id, username: fallbackName });
  }

  await loadUsers();
  document.getElementById('currentUserLabel').textContent = usersMap[currentUser.id] || currentUser.email;
  await loadMessages();

  sb.channel('realtime-chat')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, payload => {
      const m = payload.new;
      if (m.sender_id === currentUser.id) return;
      const isGlobal = activeRecipient === null && m.recipient_id === null;
      const isDirect = activeRecipient !== null && m.sender_id === activeRecipient && m.recipient_id === currentUser.id;
      if (isGlobal || isDirect) appendMessage(m);
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'profiles' }, () => loadUsers())
    .subscribe();
}

async function loadUsers() {
  const { data } = await sb.from('profiles').select('*');
  const chatList = document.getElementById('chatList');
  chatList.innerHTML = '';

  const globalItem = document.createElement('div');
  globalItem.className = 'chat-item' + (activeRecipient === null ? ' active' : '');
  globalItem.textContent = '🌐 Общий чат';
  globalItem.onclick = () => selectChat(null, 'Общий чат', globalItem);
  chatList.appendChild(globalItem);

  (data || []).forEach(p => {
    usersMap[p.id] = p.username;
    if (p.id !== currentUser.id) {
      const item = document.createElement('div');
      item.className = 'chat-item' + (activeRecipient === p.id ? ' active' : '');
      item.textContent = '👤 ' + p.username;
      item.onclick = () => selectChat(p.id, p.username, item);
      chatList.appendChild(item);
    }
  });
}

function selectChat(recipientId, title, element) {
  activeRecipient = recipientId;
  document.getElementById('chatTitle').textContent = title;
  document.querySelectorAll('.chat-item').forEach(el => el.classList.remove('active'));
  element.classList.add('active');
  loadMessages();
}

async function loadMessages() {
  const box = document.getElementById('messagesBox');
  box.innerHTML = '';
  let query = sb.from('messages').select('*').order('created_at', { ascending: true });

  if (activeRecipient === null) {
    query = query.is('recipient_id', null);
  } else {
    query = query.or(`and(sender_id.eq.${currentUser.id},recipient_id.eq.${activeRecipient}),and(sender_id.eq.${activeRecipient},recipient_id.eq.${currentUser.id})`);
  }

  const { data } = await query;
  (data || []).forEach(appendMessage);
}

function appendMessage(m) {
  const box = document.getElementById('messagesBox');
  const div = document.createElement('div');
  const isMine = m.sender_id === currentUser.id;
  div.className = 'msg' + (isMine ? ' mine' : '');

  if (!isMine && activeRecipient === null) {
    const author = document.createElement('div');
    author.className = 'msg-author';
    author.textContent = usersMap[m.sender_id] || 'User';
    div.appendChild(author);
  }

  if (m.content) {
    const text = document.createElement('div');
    text.textContent = m.content;
    div.appendChild(text);
  }

  if (m.file_url) {
    const isImg = /\.(jpg|jpeg|png|gif|webp)$/i.test(m.file_name || '');
    if (isImg) {
      const img = document.createElement('img');
      img.src = m.file_url;
      div.appendChild(img);
    } else {
      const link = document.createElement('a');
      link.href = m.file_url;
      link.target = '_blank';
      link.textContent = '📄 ' + (m.file_name || 'Файл');
      div.appendChild(link);
    }
  }

  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

document.getElementById('msgForm').addEventListener('submit', async e => {
  e.preventDefault();
  const input = document.getElementById('msgInput');
  const fileInput = document.getElementById('fileInput');
  const content = input.value.trim();
  const file = fileInput.files[0];

  if (!content && !file) return;

  let file_url = null;
  let file_name = null;

  if (file) {
    const path = `${Date.now()}_${file.name}`;
    const { error: uploadErr } = await sb.storage.from('chat-files').upload(path, file);
    if (uploadErr) {
      alert('Ошибка загрузки файла: ' + uploadErr.message);
      return;
    }
    const { data } = sb.storage.from('chat-files').getPublicUrl(path);
    file_url = data.publicUrl;
    file_name = file.name;
  }

  const { data: inserted, error } = await sb.from('messages').insert({
    sender_id: currentUser.id,
    recipient_id: activeRecipient,
    content,
    file_url,
    file_name
  }).select().single();

  if (error) {
    alert('Ошибка отправки: ' + error.message);
    return;
  }

  if (inserted) appendMessage(inserted);
  input.value = '';
  fileInput.value = '';
});

sb.auth.getSession().then(({ data }) => {
  if (data.session) initApp(data.session.user);
});
