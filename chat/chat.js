(function () {
  'use strict';

  const { apiBase, timeoutMs } = window.ChatConfig;
  const { COMMUNICATION_ERROR, validateQuestion, buildRequest, parseResponse, formatReply, formatRemaining } = window.ChatCore;
  const byId = (id) => document.getElementById(id);
  const form = byId('chat-form');
  const input = byId('chat-input');
  const send = byId('chat-send');
  const status = byId('chat-status');
  const error = byId('chat-error');
  const remaining = byId('chat-remaining');
  const log = byId('chat-log');
  const examples = document.querySelectorAll('[data-testid="chat-example"]');
  const turns = [];
  let activeRequest;

  function setSending(sending) {
    send.disabled = sending;
    input.readOnly = sending;
    for (const button of examples) button.disabled = sending;
    status.hidden = !sending;
  }

  function showError(message) {
    error.hidden = !message;
    error.textContent = message;
  }

  function appendMessage(role, text) {
    const node = document.createElement('p');
    node.dataset.testid = 'chat-message';
    node.dataset.role = role;
    node.textContent = text;
    log.append(node);
  }

  for (const button of examples) {
    button.addEventListener('click', () => {
      input.value = button.textContent;
      showError('');
      input.focus();
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (activeRequest) return;

    const question = validateQuestion(input.value);
    if (question.error) {
      showError(question.error);
      input.focus();
      return;
    }

    const { message } = question;
    const request = new AbortController();
    activeRequest = request;
    const timer = window.setTimeout(() => request.abort(), timeoutMs);
    showError('');
    setSending(true);

    try {
      const response = await fetch(`${apiBase}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit',
        redirect: 'error',
        body: buildRequest(message, turns),
        signal: request.signal,
      });
      const result = parseResponse(await response.text(), response.ok);
      if (activeRequest !== request) return;
      if (result.error) {
        showError(result.error);
        return;
      }

      const { reply, usage } = result;
      appendMessage('user', message);
      appendMessage('model', formatReply(reply));
      turns.push({ message, reply });
      remaining.textContent = formatRemaining(usage);
      remaining.hidden = false;
      input.value = '';
      input.focus();
    } catch {
      if (activeRequest === request) showError(COMMUNICATION_ERROR);
    } finally {
      window.clearTimeout(timer);
      if (activeRequest === request) {
        activeRequest = undefined;
        setSending(false);
      }
    }
  });

  byId('chat-reset').addEventListener('click', () => {
    activeRequest?.abort();
    activeRequest = undefined;
    setSending(false);
    turns.length = 0;
    log.textContent = '';
    remaining.textContent = '';
    remaining.hidden = true;
    showError('');
    input.value = '';
    input.focus();
  });

  byId('chat-view').hidden = false;
}());
