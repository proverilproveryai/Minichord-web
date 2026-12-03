import { createKnob, type KnobScale } from './module-knobs.ts';

export const percent = (value: number) => value + ' %';

type Parameter = KnobScale & {
  id: string;
  name?: string;
  model?: string;
  active?: () => boolean;
  read: () => number;
  write: (value: number) => void;
};

type Editor = {
  parameter: Parameter;
  knob: ReturnType<typeof createKnob>;
  assignment: HTMLSelectElement;
};
const defaults = ['A.level', 'B.level', 'A.cutoff', 'B.cutoff', 'delay.B', 'reverb.B'];

export class PerformanceKnobs {
  private readonly bindings: (string | undefined)[] = [...defaults];
  private readonly editors = new Map<string, Editor>();
  private readonly controls = new Map<string, ReturnType<typeof createKnob>>();

  constructor(private readonly host: HTMLElement) {}

  add(host: HTMLElement, parameter: Parameter): void {
    const { id, label, read } = parameter;
    const knob = createKnob(parameter, read(), value => this.change(parameter, value));
    const card = document.createElement('div');
    card.className = 'parameter-card';
    const assignment = document.createElement('select');
    assignment.className = 'knob-assignment';
    assignment.setAttribute('aria-label', 'Назначить на ноб «' + (parameter.name ?? label) + '»');
    assignment.addEventListener('change', () => {
      const current = this.bindings.indexOf(id);
      if (current !== -1) this.bindings[current] = undefined;
      if (assignment.value !== '') this.bindings[Number(assignment.value)] = id;
      this.render();
    });
    this.editors.set(id, { parameter, knob, assignment });
    card.append(knob.element, assignment);
    host.append(card);
  }

  render(): void {
    this.controls.clear();
    this.host.replaceChildren(...this.bindings.map((id, index) => {
      const card = document.createElement('div');
      card.className = 'performance-knob';
      const editor = id && this.editors.get(id);
      if (!editor) {
        card.classList.add('empty');
        card.textContent = 'Ноб ' + (index + 1) + ' свободен';
        return card;
      }
      const { parameter } = editor;
      const knob = createKnob({ ...parameter, label: parameter.name ?? parameter.label },
        parameter.read(), value => this.change(parameter, value));
      this.controls.set(parameter.id, knob);
      const hint = document.createElement('small');
      hint.className = 'knob-model';
      hint.textContent = parameter.model ? 'Тембр «' + parameter.model + '»' : '';
      card.append(knob.element, hint);
      return card;
    }));
    for (const [id, editor] of this.editors) {
      const own = this.bindings.indexOf(id);
      editor.assignment.replaceChildren(
        new Option(own === -1 ? 'Назначить' : 'Снять назначение', ''),
        ...this.bindings.map((binding, index) => {
          const other = binding && this.editors.get(binding);
          const title = 'Ноб ' + (index + 1);
          const label = other && binding !== id ? title + ' · ' + (other.parameter.name ?? other.parameter.label) : title;
          return new Option(label, String(index));
        }),
      );
      editor.assignment.value = own === -1 ? '' : String(own);
    }
    this.refresh();
  }

  refresh(): void {
    for (const { parameter } of this.editors.values()) this.sync(parameter);
  }

  private change(parameter: Parameter, value: number): void {
    parameter.write(value);
    this.sync(parameter);
  }

  private sync(parameter: Parameter): void {
    const value = parameter.read();
    const disabled = parameter.active?.() === false;
    this.editors.get(parameter.id)?.knob.setValue(value);
    const control = this.controls.get(parameter.id);
    if (!control) return;
    if (disabled) control.cancelDrag();
    control.setValue(value, disabled);
    control.element.parentElement!.dataset.inactive = String(disabled);
  }
}
