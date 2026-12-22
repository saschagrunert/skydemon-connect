package win

// The settings window: a Form of groups of fields, laid out in one or two
// columns as a DLGTEMPLATE, see dialogTemplate, without a resource file,
// and tested on any OS.

// FieldKind is what a FormField is.
type FieldKind int

const (
	// FieldCheck is a checkbox.
	FieldCheck FieldKind = iota
	// FieldText is a line of text, with its label to the left.
	FieldText
	// FieldChoice is a choice of radio buttons in a row, with its label
	// to the left.
	FieldChoice
)

// FormField is a field of a Form, as it opens, and as OK took it.
type FormField struct {
	// Check, if set, says what is wrong with a text field's text, if it
	// changed, before OK takes the form: the window tells, and stays
	// open, with the field focused.
	Check func(text string) error
	// Label is the checkbox's text, or what goes to the left of the text
	// or of the choices.
	Label string
	// Hint says what a checkbox switches, after its label, but not while
	// it is greyed out.
	Hint string
	// Off, if set, greys the field out and says why, e.g. "-udp given at
	// start": after a checkbox's text, else in a line below the field.
	Off string
	// Cue is the hint a text field shows while it is empty, e.g. "auto".
	Cue string
	// Text is a text field's text, trimmed of spaces as OK takes it.
	Text string
	// Choices are a choice's buttons, and Chosen the index of the one
	// picked.
	Choices []string
	Chosen  int
	Kind    FieldKind
	Checked bool
	// Secret hides a text field's text, e.g. a key; greyed out, it shows
	// none.
	Secret bool
}

// FormGroup is a box of fields with a title.
type FormGroup struct {
	Title  string
	Fields []FormField
}

// Form is what a settings window shows, filled in as OK takes it.
type Form struct {
	// Check, if set, says what is wrong with the form as a whole once
	// every field's Check passed, a *FieldError to focus its field: the
	// window tells, stays open, and the fields are as before OK.
	Check func(f *Form) error
	// Click, if set, is called by the button of the text Button at the
	// bottom left, e.g. "Open settings file", while the window stays
	// open; its error is told in a box.
	Click  func() error
	Title  string
	Button string
	// Note, if set, is up to four lines at the top, e.g. why the
	// settings file isn't used: about NoteRoom characters.
	Note   string
	Groups []FormGroup
}

// FieldError is what is wrong with a field of a Form.
type FieldError struct {
	Err   error
	Field *FormField
}

func (e *FieldError) Error() string { return e.Err.Error() }

func (e *FieldError) Unwrap() error { return e.Err }

// NoteRoom is about how many characters a Form's note shows, in a form of
// two columns: dialog units are a quarter of the font's average character
// wide and an eighth of it high, and some of each line goes as it wraps
// at a word.
const NoteRoom = noteHeight / lineUnits * (2*columnWidth + formMargin) / charUnits *
	wrapPercent / 100

// Field returns the field labelled label, nil for none.
func (f *Form) Field(label string) *FormField {
	for g := range f.Groups {
		for i := range f.Groups[g].Fields {
			if field := &f.Groups[g].Fields[i]; field.Label == label {
				return field
			}
		}
	}

	return nil
}

// The window's sizes and places, in dialog units.
const (
	formMargin = 7
	// columnWidth is a column of groups wide; groupPad goes between a
	// group's frame and its fields, groupTop above its first row, for its
	// title, and groupBottom below its last.
	columnWidth = 280
	groupPad    = 6
	groupTop    = 11
	groupBottom = 5
	groupGap    = 4
	// rowHeight is a field's row high, a text field's box as high, and
	// rowGap goes between rows.
	rowHeight = 14
	rowGap    = 3
	// labelWidth is a text field's or a choice's label wide, labelGap
	// between it and the field.
	labelWidth = 82
	labelGap   = 4
	// offHeight is the line saying why a text field or a choice is
	// greyed out high, noteHeight the form's note, of four lines.
	offHeight  = 9
	noteHeight = 34
	// buttonRowGap goes between the groups and the buttons, and Button is
	// clickWidth wide.
	buttonRowGap = 7
	clickWidth   = 80
	// checkHeight is a checkbox or radio button high, its text's line,
	// below a row's top by checkDown, and labelDown a label's.
	checkHeight = 10
	checkDown   = 2
	labelDown   = 3
	labelHeight = 8
)

// More styles, of the form's controls, and the ID of Button.
const (
	wsDisabled        = 0x08000000
	wsGroup           = 0x00020000
	bsAutoCheckBox    = 0x0003
	bsAutoRadioButton = 0x0009
	bsGroupBox        = 0x0007
	idClick           = 3
	idStatic          = 0xFFFF
	idFirstField      = 200
	shownStyle        = wsChild | wsVisible
	labelStyle        = shownStyle | ssLeft | ssNoPrefix
	tabStyle          = shownStyle | wsTabStop
)

// fieldControl is a control of a field that OK reads: a checkbox, a text
// or one of a choice's buttons, choice its index.
type fieldControl struct {
	group, field, choice int
	id                   uint16
}

// maxColumns is how many columns of groups a form has at most.
const maxColumns = 2

// layout is a form being laid out: its controls so far, in tab order, the
// controls OK reads, and the ID of the next.
type layout struct {
	items  []dialogItem
	ctl    []fieldControl
	nextID uint16
}

// formLayout lays out f: its controls, in tab order, the box's size, and
// the controls OK reads. Groups go in two columns, the first taking them
// in order up to about half their height, with more than one group.
func formLayout(f *Form) ([]dialogItem, uint16, uint16, []fieldControl) {
	columns := uint16(1)
	if len(f.Groups) > 1 {
		columns = maxColumns
	}

	width := formMargin + columns*(columnWidth+formMargin)
	l := &layout{items: nil, ctl: nil, nextID: idFirstField}

	top := uint16(formMargin)
	if f.Note != "" {
		l.items = append(l.items, dialogItem{
			text: f.Note, style: labelStyle | wsGroup, x: formMargin, y: top,
			width: width - 2*formMargin, height: noteHeight, id: idStatic, class: classStatic,
		})
		top += noteHeight + labelGap
	}

	bottom := l.groups(f.Groups, columns, top)
	buttonTop := bottom + buttonRowGap
	l.buttons(f.Button, width, buttonTop)

	return l.items, width, buttonTop + buttonHeight + formMargin, l.ctl
}

// groups lays out groups in columns from top down, and returns where the
// longer column ends.
func (l *layout) groups(groups []FormGroup, columns, top uint16) uint16 {
	split := splitGroups(groups, columns)
	y, bottom := top, top

	for index := range groups {
		x := uint16(formMargin)
		if index >= split {
			x += columnWidth + formMargin
		}

		if index == split {
			y = top
		}

		l.group(&groups[index], index, x, y)
		y += groupHeight(&groups[index]) + groupGap
		bottom = max(bottom, y-groupGap)
	}

	return bottom
}

// buttons lays out the row of buttons at top: Button, if set, at the
// left, OK and Cancel at the right of a box width wide.
func (l *layout) buttons(button string, width, top uint16) {
	okX := width - formMargin - 2*buttonWidth - buttonGap

	if button != "" {
		l.items = append(l.items, dialogItem{
			text: button, style: tabStyle | wsGroup, x: formMargin, y: top,
			width: clickWidth, height: buttonHeight, id: idClick, class: classButton,
		})
	}

	l.items = append(l.items,
		dialogItem{
			text: "OK", style: tabStyle | wsGroup | bsDefPush, x: okX, y: top,
			width: buttonWidth, height: buttonHeight, id: idOK, class: classButton,
		},
		dialogItem{
			text: "Cancel", style: tabStyle | wsGroup, x: okX + buttonWidth + buttonGap,
			y: top, width: buttonWidth, height: buttonHeight, id: idCancel,
			class: classButton,
		},
	)
}

// splitGroups is the index of the first group of the second column: of
// two columns, the groups that fill the first up to about half the height
// of all, at least one each; else none.
func splitGroups(groups []FormGroup, columns uint16) int {
	if columns < maxColumns {
		return len(groups)
	}

	total := uint16(0)
	for index := range groups {
		total += groupHeight(&groups[index]) + groupGap
	}

	split, left := 1, groupHeight(&groups[0])+groupGap
	for split < len(groups)-1 {
		h := groupHeight(&groups[split]) + groupGap
		if left+h/2 > total/2 {
			break
		}

		left += h
		split++
	}

	return split
}

// groupHeight is the height of group's box.
func groupHeight(group *FormGroup) uint16 {
	h := uint16(groupTop + groupBottom)
	for i := range group.Fields {
		h += fieldHeight(&group.Fields[i]) + rowGap
	}

	if len(group.Fields) > 0 {
		h -= rowGap
	}

	return h
}

// fieldHeight is the height of field's row, with the line saying why it
// is greyed out, if it is, and isn't a checkbox, which says it after its
// text.
func fieldHeight(field *FormField) uint16 {
	if field.Off != "" && field.Kind != FieldCheck {
		return rowHeight + offHeight
	}

	return rowHeight
}

// row is where a field goes: its row's top, and the label's and the
// field's columns.
type row struct {
	labelX, fieldX, fieldWidth, y uint16
	// off is wsDisabled for a field greyed out, else 0.
	off uint32
}

// group lays out group, the index-th, at x, top: its box and its fields.
func (l *layout) group(group *FormGroup, index int, x, top uint16) {
	l.items = append(l.items, dialogItem{
		text: group.Title, style: shownStyle | wsGroup | bsGroupBox, x: x, y: top,
		width: columnWidth, height: groupHeight(group), id: idStatic, class: classButton,
	})

	r := row{labelX: x + groupPad, fieldX: 0, fieldWidth: 0, y: top + groupTop, off: 0}
	r.fieldX = r.labelX + labelWidth + labelGap
	r.fieldWidth = x + columnWidth - groupPad - r.fieldX

	for i := range group.Fields {
		field := &group.Fields[i]

		r.off = 0
		if field.Off != "" {
			r.off = wsDisabled
		}

		switch field.Kind {
		case FieldCheck:
			l.checkbox(field, index, i, &r)
		case FieldText:
			l.text(field, index, i, &r)
		case FieldChoice:
			l.choice(field, index, i, &r)
		}

		if field.Off != "" && field.Kind != FieldCheck {
			l.items = append(l.items, dialogItem{
				text: field.Off, style: labelStyle | wsGroup | wsDisabled, x: r.fieldX,
				y: r.y + rowHeight, width: r.fieldWidth, height: offHeight, id: idStatic,
				class: classStatic,
			})
		}

		r.y += fieldHeight(field) + rowGap
	}
}

// add adds a control that OK reads, the choice-th of field of group, and
// returns its ID.
func (l *layout) add(group, field, choice int) uint16 {
	id := l.nextID
	l.ctl = append(l.ctl, fieldControl{group: group, field: field, choice: choice, id: id})
	l.nextID++

	return id
}

// checkbox lays out a checkbox field, the field-th of group, in r, with
// its hint, or why it is greyed out, after its text.
func (l *layout) checkbox(f *FormField, group, field int, r *row) {
	text := f.Label

	switch {
	case f.Off != "":
		text += " (" + f.Off + ")"
	case f.Hint != "":
		text += ": " + f.Hint
	}

	l.items = append(l.items, dialogItem{
		text: text, style: tabStyle | wsGroup | bsAutoCheckBox | r.off, x: r.labelX,
		y: r.y + checkDown, width: columnWidth - 2*groupPad, height: checkHeight,
		id: l.add(group, field, 0), class: classButton,
	})
}

// text lays out a text field, the field-th of group, in r: its label and
// its box, which hides a secret but greyed out, when it shows none.
func (l *layout) text(f *FormField, group, field int, r *row) {
	edit := tabStyle | wsGroup | wsBorder | esAutoHScroll | r.off
	if f.Secret && f.Off == "" {
		edit |= esPassword
	}

	l.items = append(l.items, label(f.Label, r), dialogItem{
		text: "", style: edit, x: r.fieldX, y: r.y, width: r.fieldWidth, height: rowHeight,
		id: l.add(group, field, 0), class: classEdit,
	})
}

// choice lays out a choice, the field-th of group, in r: its label and its
// buttons, side by side, which the arrow keys move between.
func (l *layout) choice(f *FormField, group, field int, r *row) {
	l.items = append(l.items, label(f.Label, r))

	each := r.fieldWidth / uint16(max(len(f.Choices), 1)) //nolint:gosec // a few

	for c, text := range f.Choices {
		style := tabStyle | bsAutoRadioButton | r.off
		if c == 0 {
			style |= wsGroup
		} else {
			style &^= wsTabStop
		}

		l.items = append(l.items, dialogItem{
			text: text, style: style, x: r.fieldX + uint16(c)*each,
			y: r.y + checkDown, width: each, height: checkHeight, id: l.add(group, field, c),
			class: classButton,
		})
	}
}

// label is a field's label in r, greyed out with it.
func label(text string, r *row) dialogItem {
	return dialogItem{
		text: text, style: labelStyle | wsGroup | r.off, x: r.labelX, y: r.y + labelDown,
		width: labelWidth, height: labelHeight, id: idStatic, class: classStatic,
	}
}

// formTemplate is the template of f, and the controls OK reads.
func formTemplate(f *Form) ([]byte, []fieldControl) {
	items, width, height, ctl := formLayout(f)

	return dialogTemplate(f.Title, width, height, items), ctl
}
