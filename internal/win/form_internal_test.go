package win

import (
	"errors"
	"slices"
	"testing"
)

// testForm is a form like the settings window's: groups of checkboxes,
// texts and a choice, some greyed out, a note and a button.
func testForm() *Form {
	return &Form{
		Check: nil, Click: nil, Title: "Settings", Button: "Open settings file",
		Note: "The settings file can't be read.",
		Groups: []FormGroup{
			{Title: "Start", Fields: []FormField{
				{Kind: FieldCheck, Label: "Start with MSFS", Checked: true},
				{Kind: FieldCheck, Label: "Start with Windows", Hint: "h", Off: "not on this PC"},
			}},
			{Title: "Network", Fields: []FormField{
				{Kind: FieldText, Label: "Tablet", Cue: "auto"},
				{Kind: FieldCheck, Label: "Send traffic", Hint: "the other aircraft"},
				{Kind: FieldCheck, Label: "Send GDL90"},
			}},
			{Title: "Routes", Fields: []FormField{
				{Kind: FieldCheck, Label: "SkyDemon routes"},
				{Kind: FieldText, Label: "Routes folder", Off: "-routes given at start"},
			}},
			{Title: "Accounts", Fields: []FormField{
				{Kind: FieldText, Label: "SimBrief user"},
				{Kind: FieldText, Label: "openAIP key", Secret: true},
			}},
			{Title: "Updates", Fields: []FormField{
				{
					Kind: FieldChoice, Label: "Updates", Chosen: 1,
					Choices: []string{"Releases", "Unstable", "Off"},
				},
			}},
		},
	}
}

// The form's template holds its groups in two columns, each control
// inside the box, every control OK reads with an ID of its own, greyed
// out fields disabled with why, a secret hidden, the choice's first
// button the one tabbed to, and the button, OK and Cancel last.
func TestFormTemplate(t *testing.T) {
	t.Parallel()

	f := testForm()
	b, ctl := formTemplate(f)
	p := parseSized(t, b)

	if p.title != "Settings" || p.font != dialogFont || p.style&dsModalFrame == 0 {
		t.Errorf("title %q, font %q, style %x", p.title, p.font, p.style)
	}

	if p.width != formMargin+2*(columnWidth+formMargin) {
		t.Errorf("width %d, want two columns", p.width)
	}

	// 5 checkboxes, 4 texts and the 3 buttons of the choice.
	if len(ctl) != 12 {
		t.Errorf("%d controls read, want 12", len(ctl))
	}

	byID := itemsByID(t, p, ctl)

	item := func(label string, choice int) parsedItem {
		t.Helper()

		for _, c := range ctl {
			if f.Groups[c.group].Fields[c.field].Label == label && c.choice == choice {
				return byID[c.id]
			}
		}

		t.Fatalf("no control of %q", label)

		return parsedItem{}
	}

	if it := item("Start with Windows", 0); it.style&wsDisabled == 0 ||
		it.text != "Start with Windows (not on this PC)" {
		t.Errorf("greyed-out checkbox: %q, %x", it.text, it.style)
	}

	if it := item("Send traffic", 0); it.text != "Send traffic: the other aircraft" {
		t.Errorf("checkbox with a hint: %q", it.text)
	}

	if it := item("Send GDL90", 0); it.text != "Send GDL90" {
		t.Errorf("checkbox: %q", it.text)
	}

	if it := item("Routes folder", 0); it.style&wsDisabled == 0 || it.class != classEdit {
		t.Errorf("greyed-out text: %+v", it)
	}

	if !slices.ContainsFunc(p.items, func(it parsedItem) bool {
		return it.text == "-routes given at start" && it.style&wsDisabled != 0
	}) {
		t.Error("no line saying why Routes folder is greyed out")
	}

	if it := item("openAIP key", 0); it.style&esPassword == 0 {
		t.Errorf("secret not hidden: %x", it.style)
	}

	if it := item("Tablet", 0); it.style&esPassword != 0 || it.style&wsTabStop == 0 {
		t.Errorf("text: %x", it.style)
	}

	first, second := item("Updates", 0), item("Updates", 1)
	if first.style&(wsGroup|wsTabStop) != wsGroup|wsTabStop ||
		second.style&(wsGroup|wsTabStop) != 0 || first.style&bsAutoRadioButton == 0 {
		t.Errorf("choice: %x, %x", first.style, second.style)
	}

	n := len(p.items)
	if p.items[n-3].id != idClick || p.items[n-2].id != idOK || p.items[n-1].id != idCancel ||
		p.items[n-2].style&bsDefPush == 0 || p.items[n-3].text != "Open settings file" {
		t.Errorf("last items %+v", p.items[n-3:])
	}

	if p.items[0].text != f.Note || p.items[0].class != classStatic {
		t.Errorf("first item %+v, want the note", p.items[0])
	}
}

// itemsByID are the items of p by their IDs, checking that each is inside
// the box, that no ID is taken twice, and that ctl, the controls OK
// reads, number from idFirstField and are there.
func itemsByID(t *testing.T, p parsed, ctl []fieldControl) map[uint16]parsedItem {
	t.Helper()

	byID := map[uint16]parsedItem{}

	for _, item := range p.items {
		if item.x+item.wide > p.width || item.y+item.hi > p.height {
			t.Errorf("outside the box: %+v", item)
		}

		if item.id == idStatic {
			continue
		}

		if _, dup := byID[item.id]; dup {
			t.Errorf("ID %d twice", item.id)
		}

		byID[item.id] = item
	}

	for i, c := range ctl {
		if c.id != uint16(idFirstField+i) {
			t.Errorf("control %d: ID %d", i, c.id)
		}

		if _, ok := byID[c.id]; !ok {
			t.Errorf("control %d: no item of ID %d", i, c.id)
		}
	}

	return byID
}

// The groups' boxes don't overlap, each column's in order, the first
// column's groups first.
func TestFormGroups(t *testing.T) {
	t.Parallel()

	b, _ := formTemplate(testForm())
	p := parseSized(t, b)

	var boxes []parsedItem

	for _, item := range p.items {
		if item.class == classButton && item.style&0xF == bsGroupBox {
			boxes = append(boxes, item)
		}
	}

	if len(boxes) != 5 {
		t.Fatalf("%d groups", len(boxes))
	}

	columns := map[uint16]int{}

	for i, a := range boxes {
		columns[a.x]++

		for _, c := range boxes[i+1:] {
			if a.x == c.x && a.y+a.hi > c.y {
				t.Errorf("%q overlaps %q", a.text, c.text)
			}

			if a.x > c.x {
				t.Errorf("%q, in the second column, before %q", a.text, c.text)
			}
		}
	}

	if len(columns) != 2 {
		t.Errorf("columns %v", columns)
	}
}

// A form of one group is one column wide.
func TestFormOneColumn(t *testing.T) {
	t.Parallel()

	f := &Form{Title: "One", Groups: []FormGroup{{Title: "G", Fields: []FormField{
		{Kind: FieldCheck, Label: "A"},
	}}}}

	b, ctl := formTemplate(f)
	p := parseSized(t, b)

	if p.width != formMargin+columnWidth+formMargin || len(ctl) != 1 {
		t.Errorf("width %d, %d controls", p.width, len(ctl))
	}

	// No button, OK and Cancel after the group's box and checkbox.
	if len(p.items) != 4 {
		t.Errorf("%d items", len(p.items))
	}
}

// Field finds a field by its label; a FieldError tells its error.
func TestFormField(t *testing.T) {
	t.Parallel()

	f := testForm()
	if got := f.Field("SimBrief user"); got != &f.Groups[3].Fields[0] {
		t.Errorf("Field(SimBrief user) = %p", got)
	}

	if got := f.Field("none"); got != nil {
		t.Errorf("Field(none) = %+v", got)
	}

	inner := textError("wrong")

	err := error(&FieldError{Err: inner, Field: f.Field("SimBrief user")})
	if err.Error() != "wrong" || !errors.Is(err, inner) {
		t.Errorf("FieldError %q", err)
	}
}
