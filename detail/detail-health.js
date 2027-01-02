(function () {
  'use strict';

  const region = document.getElementById('detail-health');
  const core = window.DetailHealthCore;
  if (!region || !core) return;

  function element(tag, testId, text = '') {
    const node = document.createElement(tag);
    if (testId) node.dataset.testid = testId;
    node.textContent = text;
    return node;
  }

  function nutritionSection(view) {
    const section = element('div', 'detail-nutrition');
    const title = element('h3', null, '栄養の目安（1 人分）');
    title.id = 'detail-health-title';
    section.append(title);
    if (view.state === 'none') {
      section.append(element('p', 'detail-nutrition-none', '量が分かる材料がないため、栄養の目安は出せません。'));
      return section;
    }

    const list = element('ul');
    list.append(...view.rows.map(({ text }) => element('li', 'detail-nutrient', text)));
    section.append(list);
    if (view.partial) section.append(element('p', 'detail-nutrition-partial', view.partial));
    if (view.piece) section.append(element('p', 'detail-nutrition-piece', view.piece));
    if (view.foodNotes.length) {
      const notes = element('ul', 'detail-nutrition-foodnotes');
      notes.append(...view.foodNotes.map((text) => element('li', null, text)));
      section.append(notes);
    }
    section.append(element('p', 'detail-nutrition-note', view.note));
    section.append(...view.sources.map((text) => element('p', 'detail-nutrition-source', text)));
    return section;
  }

  function substituteSection(view) {
    const section = element('div', 'detail-substitutes');
    section.hidden = view.state === 'hidden';
    if (view.state === 'hint') section.append(element('p', 'detail-substitutes-hint', view.hint));
    if (view.state !== 'list') return section;

    section.append(element('h3', null, '材料のくふう（案）'));
    section.append(element('p', 'detail-substitute-goals', view.goals));
    if (view.items.length) {
      const list = element('ul');
      for (const { text, note } of view.items) {
        const item = element('li', 'detail-substitute', text);
        item.append(element('span', 'detail-substitute-note', note));
        list.append(item);
      }
      section.append(list);
    }
    if (view.none) section.append(element('p', 'detail-substitute-none', 'このレシピには、選んだ目標に合う案がありません。'));
    if (view.withheld) section.append(element('p', 'detail-substitute-withheld', view.withheld));
    if (view.caveat) section.append(element('p', 'detail-substitute-caveat', view.caveat));
    return section;
  }

  function getProfile() {
    try {
      return window.ProfileUI?.getProfile() ?? null;
    } catch {
      return null;
    }
  }

  function show(recipe) {
    region.replaceChildren();
    region.hidden = true;
    if (!Array.isArray(recipe?.ingredients) || !recipe.ingredients.length ||
        !recipe.ingredients.every((item) => typeof item?.amount === 'string' &&
          typeof (item.id ?? item.label) === 'string')) return;

    region.append(nutritionSection(core.nutritionView(recipe)));
    region.append(substituteSection(core.substituteView(recipe, getProfile())));
    region.hidden = false;
  }

  window.DetailHealth = { show };
}());
