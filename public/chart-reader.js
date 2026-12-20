// Keep the pointer, keyboard control and vertical marker on the same reading.
export function bindChartReader(figure, { count, top, bottom, position, nearest, describe, activate }) {
  const svg = figure.querySelector('svg');
  if (!svg || !count) return;
  const selector = document.createElement('input');
  selector.type = 'range';
  selector.min = 0;
  selector.max = count - 1;
  selector.className = 'day-scrubber';
  selector.setAttribute('aria-label', 'Explorar fechas');
  const output = document.createElement('button');
  output.type = 'button';
  output.className = 'daily-readout';
  const marker = document.createElementNS(svg.namespaceURI, 'line');
  marker.setAttribute('y1', top);
  marker.setAttribute('y2', bottom);
  marker.setAttribute('class', 'reading-line');
  marker.setAttribute('pointer-events', 'none');
  svg.append(marker);
  figure.append(selector, output);
  let activeIndex = -1;
  function select(index) {
    if (index === activeIndex) return;
    activeIndex = index;
    const label = describe(index);
    selector.value = index;
    selector.setAttribute('aria-valuetext', label);
    output.textContent = label;
    output.setAttribute('aria-label', label + '. ' + activate.label);
    const x = position(index);
    marker.setAttribute('x1', x);
    marker.setAttribute('x2', x);
  }
  output.onclick = () => activate.run(activeIndex, output);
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
  selector.oninput = () => select(selector.valueAsNumber);
  select(count - 1);
  return select;
}
