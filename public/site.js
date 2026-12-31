// Menu su telefono
const burger = document.querySelector('.burger');
burger?.addEventListener('click', () => {
  const open = document.querySelector('.top').classList.toggle('open');
  burger.setAttribute('aria-expanded', String(open));
});

// Su telefono l'elenco delle categorie parte chiuso
const side = document.querySelector('.side');
if (side && window.matchMedia('(max-width: 860px)').matches) side.open = false;

// Sezioni del modulo che dipendono da una scelta (azienda, fatturazione diversa)
for (const form of document.querySelectorAll('form[data-profile]')) {
  const sync = () => {
    const data = new FormData(form);
    for (const el of form.querySelectorAll('[data-if]')) {
      const [name, value] = el.dataset.if.split('=');
      el.hidden = data.get(name) !== value;
    }
  };
  form.addEventListener('change', sync);
  sync();
}

for (const form of document.querySelectorAll('form[data-confirm]')) {
  form.addEventListener('submit', (e) => { if (!window.confirm(form.dataset.confirm)) e.preventDefault(); });
}

const all = document.querySelector('[data-all]');
all?.addEventListener('change', () => {
  for (const box of document.querySelectorAll('input[name="ids"]')) box.checked = all.checked;
});
