// Keep the pointer, keyboard control and vertical marker on the same reading.
export function bindChartReader(figure, { count, top, bottom, position, nearest, describe, dateAt }) {
  const svg = figure.querySelector('svg');
  if (!svg || !count) return;
  svg.setAttribute('tabindex', '0');
  svg.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight Home End');
  const output = document.createElement(dateAt ? 'button' : 'output');
  if (dateAt) output.type = 'button';
  output.className = 'daily-readout';
  const marker = document.createElementNS(svg.namespaceURI, 'line');
  marker.setAttribute('y1', top);
  marker.setAttribute('y2', bottom);
  marker.setAttribute('class', 'reading-line');
  marker.setAttribute('pointer-events', 'none');
  svg.append(marker);
  figure.append(output);
  let activeIndex = -1;
  function select(index) {
    if (index === activeIndex) return;
    activeIndex = index;
    const label = describe(index);
    output.textContent = label;
    if (dateAt) {
      output.dataset.historyDate = dateAt(index);
      output.setAttribute('aria-label', label + '. Abrir diario');
    }
    const x = position(index);
    marker.setAttribute('x1', x);
    marker.setAttribute('x2', x);
  }
  svg.onkeydown = event => {
    const keys = { ArrowLeft: activeIndex - 1, ArrowRight: activeIndex + 1, Home: 0, End: count - 1 };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    select(Math.max(0, Math.min(count - 1, keys[event.key])));
  };
  function selectAt(event) {
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    select(nearest(point));
  }
  let pointer = null;
  svg.onpointerdown = (event) => {
    if (!event.isPrimary || event.button !== 0 || pointer !== null) return;
    pointer = event.pointerId;
    svg.setPointerCapture(pointer);
    selectAt(event);
  };
  svg.onpointermove = (event) => {
    if (event.pointerId === pointer) selectAt(event);
  };
  svg.onpointerup = (event) => {
    if (event.pointerId !== pointer) return;
    selectAt(event);
    pointer = null;
  };
  svg.onpointercancel = svg.onlostpointercapture = (event) => {
    if (event.pointerId === pointer) pointer = null;
  };
  select(count - 1);
  return select;
}
