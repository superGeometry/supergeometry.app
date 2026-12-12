# superGeometry.app manual

How to use [superGeometry.app](https://supergeometry.app), from the first sketch to the printer.
(Short version: the [README](../README.md). Inside the app, **More → Help** says what every button
does and **More → Tutorial** builds a first part with you.)

## Contents

1. [The idea in one minute](#the-idea-in-one-minute)
2. [Your first part: a box with a hole](#your-first-part-a-box-with-a-hole)
3. [Second part: a vase](#second-part-a-vase)
4. [Moving around](#moving-around)
5. [The screen, piece by piece](#the-screen-piece-by-piece)
6. [Sketching](#sketching)
7. [Making and changing solids](#making-and-changing-solids)
8. [Exact sizes, variables and the numpad](#exact-sizes-variables-and-the-numpad)
9. [History: change anything later](#history-change-anything-later)
10. [Saving, opening, exporting, printing](#saving-opening-exporting-printing)
11. [Tips for phones, tablets and headsets](#tips-for-phones-tablets-and-headsets)
12. [Keyboard shortcuts](#keyboard-shortcuts)
13. [When something doesn't work](#when-something-doesnt-work)
14. [For AI assistants](#for-ai-assistants)

---

## The idea in one minute

Almost everything follows the same rhythm:

1. **Draw a flat shape** - a *sketch* - on a plane or on a face of a part.
2. **Turn it into a solid** - pull it up (*Extrude*), spin it around an axis
   (*Revolve*), or move it along a path (*Sweep*).
3. **Select something and change it** - tap a face, an edge or a whole body:
   it can be dragged by itself (or by its arrow or dot), or typed; the buttons
   beside it hold the next likely tools, Delete and More, and the line at the
   bottom has every tool by group.
4. **Every step is remembered** in *History*, so you can go back and change a
   size later - everything after it updates.

There's no wrong order. Undo (bottom left) is always one tap away.

---

## Your first part: a box with a hole

1. A new project opens straight in a sketch on the floor, looking down at
   it, with **Line** on. (Any other time: tap **Sketch** on the line at the
   bottom, then a plane or a flat face.)
2. Tap **Draw**, then **Rectangle**; tap one corner, tap the opposite corner. While you draw,
   type a number for an exact size (e.g. `40`, Tab, `30`, then Enter or a
   click): with a mouse the sizes show in small tags by the pointer, the one
   a typed number goes to lit. The ways a tool can
   be used (Rectangle: Center, Diagonal, 3 Points) are on the line while it is on.
3. Tap **Draw**, then **Circle**; tap a centre inside the rectangle, tap again for the size
   (or type `8`).
4. Tap **Exit** at the end of the line. The view swings round to a
   three-quarter view.
5. Tap inside the rectangle (but outside the circle): that region turns blue
   and an **arrow** appears. Drag the shape itself, or its arrow, up - or type
   `20`: drawn on a plane, up makes a new body (down would cut). Tap the tick.
   You now have a box with a round hole.
6. Tap the top face of the box and drag it to make it taller - the hole
   follows. Tap an edge and drag it **outward** for a rounded edge
   (*fillet*) or **inward** for a bevel (*chamfer*). Tap the hole's wall:
   **Thread** is first under **More**, the button beside it.
7. **More → Print / Share** says whether it is fit to print and saves it as
   3MF, STL or STEP.

## Second part: a vase

1. **Sketch** on the **XZ** plane (a standing plane).
2. Draw the outline of *half* the vase with **Line** and **Spline**: a
   vertical line on the centre (this is the axis), a line along the bottom,
   a spline for the side and a line across the top, back to the axis.
3. Exit the sketch, tap the region, then **Revolve** and tap the vertical
   line as the axis. 360° makes a full vase.
4. Want a thread or a spring instead? In Revolve, drag the arrow on the axis
   (**Travel**) and set the angle above 360°.

---

## Moving around

| | Mouse | Touch / pen | Headset controller |
|---|---|---|---|
| Turn the view | right-drag (or Alt + left-drag) | one-finger drag | drag with the trigger |
| Move the view | middle-drag (or Shift + right-drag) | two-finger drag | - (use the view cube) |
| Zoom | mouse wheel | pinch | thumbstick / pinch |
| Roll the view | ⟲ ⟳ on the view cube | twist two fingers | - |
| Select | click | tap | point and trigger |
| Select several | left-drag a box on empty space, or Ctrl + A for everything | tap one after another | point and trigger |
| Select a whole body | double-click | double-tap | double-trigger |
| Deselect | Esc or click empty space | tap empty space | tap empty space |
| Step back | right-click or Esc | - | - |
| Undo / Redo | Ctrl + Z / Ctrl + Y | tap with two fingers / with three | - |
| A menu by the pointer | right-click | press and hold still (on a part: then lift) | press and hold |

- **Used to another program's mouse?** Settings → Controls makes the buttons
  turn, move and zoom the view as they do there: Onshape and Tinkercad (the
  way the app comes), Fusion / Inventor / Revit / AutoCAD, SolidWorks,
  Creo / Solid Edge / Blender / SketchUp, NX, CATIA / FreeCAD, or Rhino -
  and sets which way the wheel zooms.
- **Right-click steps back**: first what's half done or picked, then the
  drawing tool, then out of the sketch; in other tools it backs out. With
  something selected, right-click shows its tools by the pointer.
- **A tap picks that thing** and lets the last pick go; tap it again to drop
  it. Shift, Ctrl or the **+** beside the pick's name adds to the pick. With
  a face or an edge picked, **Whole body** beside its name picks the body (a
  double tap on the model does too).
- **A list opened from the line stays up** while you turn, move or zoom the
  view; it goes when you choose something in it or tap the model.

- **Fit**: double-tap the view cube to get everything on screen.
- **View cube** (top right): tap a face for a straight-on view (Top, Front…);
  ⟲ ⟳ at its top corners turn the view by 90°. On a touch screen two fingers
  twisted roll it by any amount, about the point between them; let go near
  level or near a quarter turn and it goes there. A rolled view comes level
  again as you turn it.
- **Orbit centre** (the cube's bottom-left button): tap it, then tap a point -
  the view now turns around that point. Fit resets it.
- **Views** (the cube's bottom-right button): standard and saved views; tap
  again to close.

---

## The screen, piece by piece

**Top bar** (top centre) - the project name (tap to rename), **File** (new / open / save /
export), **Items** (a list of everything, with eyes to hide or show and
folders to group; each kind - Bodies, Sketches, Planes & axes, Images - folds
away under its heading), **History**, **More** (fullscreen, Help, About,
support).

**The line at the bottom** is how every tool is reached. Tap part of the
model: a tag over the line names what is picked, and the line shows the
groups - Sketch, Freeform, Transform, Construct, Modify, Combine, Create -
each a list: what can be done with that pick first, then the group's other
tools in a quieter part (each asks for its own pick as it starts). The group
whose list is open stays lit. **More**, at the end of the line, holds only
what is not on the line already: Insert, BIM, Section View, Measure,
Variables, Print / Share, and the pick's own (Delete, Colour, Isolate). Tap a
tool and the line becomes its settings: tap a number to type it or drag it
sideways, tap a word to change it, tap the model to fill a blank; the tick
finishes, the cross takes it back. On a phone held upright a tool shows its
size and what it still needs tapped, and the rest is one word, **Options**.
In a sketch the line holds Draw, Modify and Transform.

**Looks ahead** - with a mouse, the pointer over a tool draws what it would
do in dashed yellow on the model before anything starts: a face's outline
lifted (Extrude, Offset Face) or sunk (Shell), the lines a Fillet or Chamfer
runs between, a row or a ring of copies for a pattern.

**Quick buttons** - round buttons beside a pick, **More** always right
before **Delete**. A flat face has Sketch, then **More**, then **Delete**.
A round face, the side of an ellipse, an edge and a whole body have only
**More** and **Delete**. An edge or face of a freeform has **Edit
Freeform**, then **More**, then **Delete**; a point of one only **Edit
Freeform** (its points are moved there). More opens
every other tool that pick has, in one order whatever is picked: Thread,
Move, Fillet, Chamfer, Extrude, Offset, Plane, Split, Shell, Scale and so on
(one the pick cannot use is left out and the next moves up - a round face
starts with Thread, a flat face, an edge or a body with Move), the two
patterns are one **Pattern** button, and the tools you start most from these
buttons are lit a little (counted on this device only). On a computer the
list shows everything without scrolling. In a sketch: Construction and
Delete. On a phone they are smaller, their names the same size.
**Settings → Quick buttons** switches them off, for working from the
line at the bottom alone: every one of those tools is on it too.

**Right edge** - **Fit**, **Display** (shaded, wireframe, X-ray; zebra
stripes, a curvature map and, for printing, an **Overhang check** that turns
the faces needing support red) and
**Video guide**: rest the pointer on a tool - on the line at the bottom, in its lists, on the round buttons beside a pick, or on the buttons at the sides of the screen - and a small window acts out what it does on a tiny part: a pointer taps and drags what you would, the steps in words under it (green: added, red: taken away, yellow: picked). Worked by finger (a phone, a tablet without a pen), a tool just started shows the same at the top of the screen until you press the workspace; on a phone it is a small strip at the top, to the left of the view cube, and any button tapped that has a picture shows it there. The X in its corner switches the video guide off. Each line of words stays long enough to read. A sketch's tools and constraints and Edit Freeform's buttons each have their own. It takes the place of the guide text; More > Video guide switches it off.

**What a step changes** is drawn on the model in dashed lines, in every tool and when a step is opened again from History: green for what is added, red for what is taken away (a face turned shows both; Scale keeps the shape as it was in white; Thread shows none, the thread itself is the change; nor does a step that changes about the whole body, such as a new body, a copy or two bodies joined, where the lines would only cover the shape). What is picked is shown in a soft yellow with a dashed outline.

**Settings**: one sheet with Units & grid, Snapping, Appearance and (with a
mouse) Mouse, each row saying how it is set now, then the two switches:
Number pad on screen and Quick buttons.

**Bottom left** - Undo / Redo (up to twenty steps back are put on screen at once, not built again: fewer on a big project, or on a phone).

**A tool's settings** - the values for whatever you're doing (sizes, counts,
options) are the words on the line while the tool is open, with Cancel and
Done at its end. The size that is dragged is also in a box on the model:
tap it to type.

---

## Sketching

Tap **Sketch** and pick where to draw: an origin plane (tap it, or the
**XY** floor / **XZ** front / **YZ** side buttons), a flat face of a part, or
one of your construction planes (all of them under **Plane** on the line) -
or **3D Sketch**, to draw lines between points on parts. The floor,
front and side planes are seen from above, the front and the side. In a
straight-on view (Front, Top…) Sketch goes on the face you're looking at.
Sketches on a face measure X / Y from the model's origin.

**Drawing tools:** Line (keeps going from the last point; tap the first point
to close, which ends the line), Arc (two ends, then the bend - or by centre; an end placed on a line's end shows, dashed, the bend that runs smoothly on from that line, and the third point snaps to it), Spline (smooth curve through points;
*Fit* or *Control* points, or *Draw*: press and drag freehand like a pencil - the stroke
is cleaned up into a few lines, arcs and smooth curves, corners kept, so an extrusion
gets a handful of faces, not hundreds; end where you began to close it), **3D Sketch** (offered when a sketch starts,
beside XY, XZ and YZ, and under Draw only in a 3D Sketch - a sketch on a plane leaves it out: straight lines between points on bodies, like a wireframe. Tap points on a body - a line can go
on to another body. Points snap to corners and to lines already drawn, lit yellow. Tap the first point again (or
**Close**) to close a shape; a right-click, Esc or a double tap ends the line, and the next tap starts another. 3D Sketch
stays on until the tick: a right-click or Esc just after a shape closes does not put it down. Closed
shapes that lie flat extrude like any sketch's - a **New** body to begin with. **Generate Geometry**, beside **Draw**,
turns all the shapes into faces, and makes a solid where they close all round; it follows the lines when they change),
Rectangle (diagonal / centre / 3 points), Circle
(centre, 2 points or 3 points), Ellipse (with an Angle), Polygon, Text (pick a font - Sans, Serif, Mono, Narrow, Bold caps,
Script - or **Import font…** a .ttf / .otf / .woff of your own; each letter keeps the font's curves as
a few lines, arcs and smooth curves, so extruded text has a face per side, not hundreds), Project
(copies body edges or other sketches' curves here).

**Exact sizes on touch screens:** after the first tap of a line, rectangle,
circle, polygon or ellipse the line has the shape's sizes (on a phone, behind
**Values**): a line's **Length and Angle**, a rectangle's Width and Height, a
circle's Diameter; an arc by centre takes its Radius and the Start and End
angles. Type them, and the tick puts the shape in. Grid snapping follows the zoom
(1 / 5 / 10 mm) so a tap lands where a fingertip can tell apart. A typed shape
is placed with Enter or Done.

**Drawing guides** (on a curve, midpoints, extensions, parallel /
perpendicular, where two cross) are kept as constraints. Dragging a point onto
another joins them.

**Fill Pattern:** a closed shape filled with lines from edge to edge (straight, crossed, zigzag, waves) or with
small shapes (dots, honeycomb, squares, diamonds). One tap inside the shape fills it; its spacing and size are a
share of the shape, in percent (5 gives about twenty rows on a shape of any size), and the pattern follows when
they or its angle are changed. The strips and cells are shapes to extrude or cut, for textures.

**Edit tools:** Offset Edge (parallel copy; several edges together, or whole outlines; an ellipse's
offset is the curve the same distance from it all along, a spline), Fillet and
Chamfer (round or bevel a corner where lines or arcs meet; tap the next corner
to go on), Mirror (the selected shapes, across a line or an axis), Trim (cut
away between crossings - tap, or swipe across several - or *Join* two lines
on one axis), Align (put a line onto another line's axis), Extend (arcs carry
on along their circle), Split, Move/Rotate (gimbal, or Rotate About a tapped
centre), Scale, Pattern (linear with an arrow you drag, or circular around a
centre), Delete. Tools with options start with the option you used last.
Tapping empty space finishes Offset, Move, Scale, Pattern, Rotate and Mirror.
A copy made with the **Copy** switch (by the gimbal, or in Move/Rotate, Rotate
About and Scale) keeps the constraints that lie within it: joined corners,
level and upright lines, sizes. Change one of its sizes and the rest follows.
So does the blue tick: while a tool is on, the line at the bottom holds only that tool's own
buttons, Sketch view and the tick. The tick finishes what the tool has set up and puts it down,
and Draw, Modify, Transform, Delete and Exit are on the line again.

**Select** (in a sketch): tap curves to select them, double-tap for a whole
shape - every line joined to it round the outline. A tap on one side of a Rectangle or a Polygon
picks that side alone: the shape becomes its lines, joined at the corners (a rectangle's kept
square, as when a corner is dragged; a polygon's corners then move freely), and a double tap
picks the whole outline again. Drag points or curves, or use the gimbal. Tap an arc or circle to type
its radius. The panel's **Select last** picks what your last step made.

In a sketch on a face, tap a closed shape (a rectangle, circle, polygon,
ellipse or closed outline) and two boxes show how far it is from the face's
edges: along the sketch's X and along its Y, to the nearest edge each way, as
a hole shows its sizes from the edges. A rectangle, circle, polygon or ellipse
is measured from its centre; a closed outline of lines or curves, from its
nearest side. They follow the shape as you drag it. Type a value in one and
press Enter: the shape moves to that distance from that edge and stays there.
The face made bigger or smaller later, it keeps that distance from that edge
(a straight edge square to the axis; from a round edge it is only moved). The
box then gives way to a dimension on the sketch, which you tap to change like
any other.

In a sketch on a plane (XY, XZ, YZ or one of your own), a closed shape drawn
inside a bigger one shows the same boxes, measured to the bigger shape's sides:
the smallest closed shape round it, or a loop of lines. Typed, it stays that far
from that side when the bigger shape changes size.

A line begun on the end of another line shows, dashed in yellow, where that
line would carry on: aim along it and the pointer snaps onto it (**In line**),
and the two lines stay running the same way.

Lines lying on one another are shown: the stretch two or more lines share
is dashed in orange, right on the line (the same circle drawn twice is
dashed too), so a second line hidden under the first can be seen and deleted.

**Construction lines** are helpers: they guide the drawing but don't make
regions. **Construction**, right after **Draw** on the bottom line, is a switch: lit blue, the
lines drawn next are construction lines; tapped again, regular lines. With lines picked, their own
**Construction** switches them.

**Constraints** keep a drawing in shape: horizontal, vertical, parallel,
perpendicular, tangent, equal, coincident, lock, distance, angle and size
dimensions. Select one or two things, then tap a constraint (the first thing
picked stays put, the others adapt to it). A point can be picked on its own: a line's end,
or the centre of a circle, a rectangle, a polygon or an ellipse - tap it (on a line that is
picked already, the tap picks its end instead of the line). **Lock** then holds that point
alone, and two points picked can be made **Coincident** (a line's end on a circle's centre) - from the
bottom line, or the round **Constraints** button beside the points. Constraints are strict: one that
contradicts those already there isn't added - remove the old one first, or
switch **Auto constrain** off; a typed value that can't be met is refused
rather than bending the sketch. Their marks are small and faint, a colour per
kind, and never catch a tap meant for the drawing. Show or hide their column
with the **Constraints** button at the right edge while sketching.

Any closed shape becomes a **region** (blue when selected) you can extrude,
revolve, sweep or loft. Overlapping shapes split into separate regions.
Tapping a region shows Extrude's arrow - drag it or the shape itself, or
type a height - with Sketch and Revolve on the buttons beside it. While the
arrow is still at 0, tapping more regions of the same sketch adds them;
**All shapes** takes every shape at once. Double-tap a shape to open its
sketch. A sketch stays in view until every region of it is used.

---

## Making and changing solids

- **Extrude** - pull a region or a face. **Operation** (Auto, New body, Add,
  Cut, Intersect): Auto goes by direction - on a plane + is a new body and -
  a cut, on a face out adds and in cuts. Several shapes of a sketch pulled up as a new body are a body
  each where they stand apart (shapes that touch are one). **Taper end %** sizes the far end (100 none, 0 a
  point: a spire, a pyramid or a cone in one step) - type it or drag the box
  left / right. Extrude starts at the last distance.
- **Revolve** - spin a region around an axis (a separate line, a side of a
  rectangle or outline, a round edge, or one of your axes by name);
  **Travel** moves it along the axis at the same time (threads, springs).
- **Sweep** - move a region along a path (one tap takes the whole joined run
  of lines and arcs; tap a piece again to drop it). **Loft** - blend between
  profiles.
- **Shell** - hollow a body; tapped faces become openings (Clear empties the
  list).
- **Offset Edge** (an edge picked), or **Offset from Edge** (a flat face picked) - lines on a flat face at a
  distance from its edges, made as a sketch on the face (they split it into shapes to extrude or cut).
  **Single**: tap one edge or several - a line alongside each straight one, right across the face, all at the
  distance (drag the double arrow or type); beside a round one (a hole's rim, a rounded corner, a curve) the same
  curve that far from it, whole: the circle round a hole, or inside a disc's rim. **Chain**: no edge to tap - the face's whole outline brought
  in (a negative distance takes it out), made again from the face whenever the face changes.
- **Starting sizes** - a tool starts at a size taken from what it is used on, so the change shows on a
  small part and on one a metre across: a fillet or chamfer at a tenth of the shortest edge picked, a
  shell at a twentieth of the body, an offset plane at a quarter of its face. If that size cannot be
  built, the tool steps down to one that can. Type or drag to change it.
- **Fillet / Chamfer** - tap edges, drag the dot (outward rounds, inward
  bevels) or type a size in the box on the model; variables work too. A
  fillet that can't be made leaves the edge sharp with a note in History.
  On a faceted body (flat faces only) with every edge picked, the whole body
  is rounded as a ball rolling over it leaves it: corners where five or six
  edges meet, and folds that go inwards, come out whole.
- **Direct touch** - what is picked is dragged by itself: a face pushed or
  pulled, a sketch's shape pulled up into a solid, an edge rounded, a body
  slid over the floor. On a touch screen press and hold a face, shape or edge
  and pull, in one touch. Lifted without pulling, the press brings the list of
  what can be done with it, as a right-click does.
- **Faces** - drag the arrow to push/pull a face: its neighbours follow,
  curved ones included; fillets next to it are kept. The side of an ellipse
  or a closed spline pulled straight (a boss, a pocket, a prism) has the
  arrow too: it moves square to itself, the shape grown or shrunk all round
  by that much, as long as its ends are flat. **Move/Rotate Face**
  (a gimbal on the face) moves it every way and turns it about its normal. A
  picked face lists only what works on the face; body tools (patterns,
  mirror, translate, move body) come with a picked body. Scale, Replace (onto
  another face's plane) or **Delete** a face, fillet or chamfer: the
  neighbours carry on along their own surfaces until they meet, as if it was
  never there.
- **A pocket, hole or boss as one piece** - pick all its faces (a pocket's
  walls and floor, a boss's sides and top, a hole's round wall) and choose
  **Move/Rotate Faces**: the gimbal moves it every way and its ring turns it
  about its own direction. Drag the gimbal's middle dot to a corner, an edge or
  a face to put the gimbal there: the arrows turn to point that part's way and
  the faces stay where they are. The place it left becomes plain face again; it keeps
  its size where it goes. Moved straight into or out of its face, it stays
  standing in that face: a pocket goes deeper or shallower, a boss taller or
  shorter. Moved part off the body, what is off it is gone (a pocket becomes a
  notch). **Delete Faces** with the same faces picked takes it away and leaves
  the plain face, as if it was never made.
  Opened again from History, a move shows how far it went in a box by the
  gimbal: type a new distance to move it that far the same way, Enter keeps it
  (a step that only turned shows its angle). ΔX, ΔY and ΔZ are in the bar.
- **Edges and corners** - a straight edge picked shows its Move/Rotate
  gimbal; the faces around it tilt to follow (Fillet / Chamfer are in the
  list). Every edit is checked: one that would tear the body open stops with a
  message instead.
- **Mirror** asks for its plane: a face, one of your planes, XY, XZ or YZ - or
  **Draw mirror line**: two taps on the floor (they catch on the grid, corners
  and edge ends), and the mirror stands upright on the line between them. It
  works for a whole body and for a feature alike.
- **Mirror or pattern a feature**, not the whole body: tap a face of the
  feature (a boss, a pocket, a rib - anything a later step made on the body),
  then Transform, Mirror (it says "mirrors this feature") and tap the plane.
  The feature is built again on the other side, in the same body, with
  everything that was made on it: the hole drilled in it, the fillet round
  its foot. It stays tied to the original, so changing the boss changes its
  mirror image. The sides stay alike afterwards too: what you make on the
  feature or on its mirror image is made on the other as well. The chain
  button on the step's line in History, before the eye, unlinks them (each
  side by itself from then on); tap it again to link them. Pattern - Linear and Pattern - Circular repeat a feature the
  same way. With the whole body picked (double-tap), Mirror and the patterns
  work on the body, as before.
- A body that stands at an angle: in Move/Rotate, drag the gimbal's middle
  dot onto a straight edge, a corner or a flat face of it and the gimbal turns
  to point that part's way - its arrows then move the body along that edge or
  square to that face, its rings turn it about them.
- **Transform** - Move/Rotate (gimbal, with a Copy switch: after a drag the
  panel stays for exact values; copies are independent bodies, **Link** keeps a
  freeform copy following its original), Scale (its three ways are on its line: Uniform,
  X / Y / Z for each direction by itself, By reference for two points and the distance they should be), Translate (from a point to a point; the origin, 0, 0, 0, can be tapped too), Mirror,
  Rotate Around Axis (a round edge gives an axis through its centre),
  Patterns. A body of a pattern picked: **Whole Pattern** selects the rest.
- **Union / Subtract / Intersect** - combine bodies (they need to touch to
  unite), cut one from another, or keep the overlap. Subtract and Intersect
  open a tool: tap the body to change (marked **+**), then the bodies to cut
  with (marked **−**); **Keep modified body** / **Keep subtracted bodies**
  leave copies. Two overlapping bodies picked: all three are in the list.
  Many tools at once are one checked cut.
- **Split Body** - by a plane (yours, by name) or a face.
- **Hole** - tap a flat face where a screw goes, then Hole: choose the screw
  (M2 to M12) and the head (none, a counterbore for a cap screw, a countersink)
  and the hole has the right sizes, right through or to a depth. Each size can
  be typed over (a printer that makes holes tight wants a few tenths more).
  Drag its dot to move it: it catches on the middle of the face and on the
  centre of a round edge (a boss) and stays there; anywhere else, type its two
  distances from the nearest edges, which it keeps when the part is resized.
  It also catches on the point where an axis passes through the face, and on a
  sketch drawn on the face: the end of a line, where lines meet or cross, the
  centre of a circle. Lay the holes out as a sketch, then tap each one.
  It is one step in History, opened again like any other.
- **Enclosure tools** - the second row of Create has what a printed case
  needs beyond its walls. Each is one step in History.
  - **Lip** - tap the rim (the flat face on top of the wall): a band along it
    is raised, on the inside or the outside of the rim. On the other half
    choose **Groove**: the same band cut in, with a clearance, so the two
    halves sit in each other.
  - **Boss** - a post for a screw, by the screw's size (M2 to M8), with the
    hole for a screw that cuts its own thread or for a heat-set insert, and up
    to eight ribs round its foot that stop at a wall they meet. Put down and
    moved like a hole.
  - **Snap Fit** - a springy **Hook** standing on a face, turned to face any
    way, and the **Slot** in a wall it clicks into (the hook's size and a
    clearance).
  - **Rib** - lines of a sketch made a thin wall: drawn on a face it rises
    from it, drawn above the body it goes down to it, and straight ends run
    on to the walls they point at.
- **Thread** - tap a round face or a hole's rim: a shank at the nominal size
  gets an outside thread, a hole at the tap-drill size an inside one. The
  pitch starts at the ISO coarse pitch (the line says what it makes, e.g.
  M10 × 1.5); left-hand as an option; free ends get a 45° lead-in.
- **Repair Body** - fixes an imported or broken body (gaps, bad faces,
  slivers, inside-out) without changing its shape or size.
- **Thicken** (Modify, or a face or an open surface picked) - a surface given a
  thickness. An open surface (a Fill, a 3D Sketch's surface) becomes a solid: one
  way, the other way with a negative thickness, or **Both sides** (half each
  way). On the faces of a solid, a slab that thick is added on them, its sides
  square to the face (Offset Face moves the face and its neighbours follow); a
  negative thickness cuts it into the body; **New body** leaves the slab a part
  of its own - a gasket, a plate, a liner.
- **Fill to Plane** - an open freeform surface becomes a solid by filling
  the gap down (or up, or across) to a plane.
- **Freeform** - organic shapes: start from a box, sphere, cylinder or plane
  (its size and rows on the line) and pull its cage points, edges and faces.
  The tick on a new shape keeps its size and place and leaves it open to shape
  straight away; the tick again makes it a body.
  Tap picks the closest point, edge or face, and each tap adds to what is
  picked, as on a body - a point, then an edge, then a face, moved together
  by the gimbal; tap a picked one to let it go (tap a face again where you
  just did for the one behind it), empty space for all; press on empty space and drag a box to pick the points, edges and faces
  under it (to the right: what is wholly inside; to the left: all it touches;
  those behind too - a whole slice from a side view). On a touch screen, switch
  on **Drag to select** on the line, and a finger draws the box.
  The line chooses what the gimbal does: **Move**, **Turn** or **Scale**
  (an exact value goes in the gimbal's value box). With Move, drag
  the gimbal's middle dot onto a cage point, edge or face: it snaps there,
  and let go its arrows point that part's way (along an edge, square to a
  face or to the faces round a point); Turn then turns about it, and a move
  takes it along. Let go of the
  gimbal and its value box stays where it was: type the exact value there
  after all (the same drag again, to that value), or a variable or formula
  (or pick one with **ƒx**): points moved along an arrow, or faces pushed,
  then follow it, and move again when it changes. Cage tools:
  **Extrude faces** (Length, Bend, Taper and Steps sliders - a spout in one
  go), **Bridge faces** (two faces become a tube; two looking the same way
  arch into a handle, with Arch and Segments; a bridge made right beside
  another becomes one wider bridge with it), **Inset**, **Add edge loop**,
  **Add detail**. While a freeform is edited, tap another freeform shape of
  the project and it becomes a piece of the one being edited: its points,
  edges and faces are there to pick, and a face on each can be joined with
  **Bridge faces**. The two are one freeform from then on (the other goes
  from Items and History as a shape of its own); Undo takes it out again. A
  shape that other steps use stays as it is. **Symmetry** mirrors every move across a plane: tap a face,
  then its mirror image on the other side of the shape (or pick one or both
  first), and the mirror goes midway between them - or choose X / Y / Z
  (it is on the line with nothing, only faces, or everything picked). It
  needs a shape that is the same on both sides: two faces that are not each
  other's mirror image are refused, and points with no mirror image move alone.
  The plane is kept with the shape and shown with its mark. With one there,
  **Add mirror** adds a second (and a third) the same way: moves are mirrored
  across each, and across them together (two square planes: four copies of
  each point). **Add**, on the line before Symmetry, puts one more box,
  cylinder, sphere, torus or surface in the shape being edited, beside what
  is there (a surface asks for its plane): set its size, drag the arrows to
  put it in place, then shape it with the rest, bridge faces to it or connect
  edges to it. Pieces that run into each other are made one solid; pieces
  apart stay one body in several pieces. With open edges picked on two of
  the pieces (the same number on each), **Connect** is a button on the line:
  faces between them, which makes the two one piece. The same button joins
  two rows of open edges of one surface: the two ends of a strip bent round
  become a closed band. Points picked on an
  open border → **Extend surface** adds a face beyond each border edge
  between them; with edges of an open border picked (one or several - a
  surface's outer edge, or the edge of a hole left by deleted faces)
  **Extend surface** is a button on the line: a new face beyond each, its
  outer edge picked to drag further out - on a surface with a thickness too.
  A hole's edges picked, all or some, go straight out of the hole, every
  point the same way, as Extrude pulls a face. An edge extended beside one
  extended before joins it; with the earlier outer edge still picked, only
  the newly picked edge is extended.
  A new shape's sizes stay on the line after it is moved by its arrows, to
  be changed where it now is; they go once it is tapped to shape it. In
  Items a freeform body is Freeform Body 1, 2… Undo / Redo step through the cage changes. A shape that
  passes through itself shows red and is refused. With edges picked the line
  has Move / Turn / Scale, **Edges** - one menu of what can be done to them
  (Sharp or Smooth edge, Sharp or Smooth loop, Add or Remove edge loop,
  Bridge holes, Round edge), **Fill hole** (a hole's edge picked: closed
  with faces; a tube's two open ends filled make it a closed body),
  **Fill to a plane…** (an
  edge of a hole's rim) and **Select**. A box dragged from empty space picks
  points, edges and faces under it (to the right: what is wholly inside; to
  the left: all it touches). **Select**, at the end of the line, then keeps
  only **Points**, **Edges** or **Faces** of what is picked; with nothing
  picked it picks every one of that kind, and **All** picks everything. Delete faces to open it up (the hole's edges are then picked, ready for **Extend surface**); tap
  an edge of a hole → **Edges** › **Fill hole** to close it again, or **Fill
  to a plane…** (then tap a plane or a flat face: walls go straight down from
  the hole's edge to it, with a flat bottom there - a stand under a shape).
  Faces picked → **Fill to a plane…** (on any shape): tap a plane or a flat
  face and the picked faces go straight down to it - walls from their outline,
  a flat bottom there. On an open surface with every face picked, or with
  nothing picked, **Fill to a plane…** keeps the surface and fills the space
  between it and the plane: a solid body. Instead of a plane, a face of a
  freeform shape can be tapped: the walls go to the flat plane lying against
  that face where you tap. With anything picked, an open shape's line is the same
  as a closed one's (a hole's own tools only for its rim edges or border
  points). With nothing picked, **Thickness…** turns the open shape into a solid wall -
  drawn on the shape as you set it, Up, Down or Symmetric, and with **Round
  edge** on (as it is for a new thickness) its open edge rolled over as drawn,
  or cut square with it off. **Sharp edge** is for edges inside the shape (an
  open edge ends sharp already). A hole with an odd number of edges
  is closed by making the cage twice as fine first (the shape doesn't change).
  **Connect**: pick border edges (each tap adds) on one surface or on two - two
  edges get a face between them, two rows a strip, two hole rims a tube; two
  surfaces become one, ready for a Thickness. Both sides need the same number
  of edges.
- **Copy a sketch to another plane** - tap a region of a finished sketch →
  **Copy to Plane**: drag the blue arrow to a parallel plane, or type the
  distance (Copy off moves it instead).
- A new plane is drawn by what it was made from: in front of the face it is
  offset from and half as big again as that face, between a midplane's two
  faces, round its three points, on the edge it crosses.
- **Construct** - helper planes: offset (drag its arrow), midplane, through
  3 points, on a curve at a point, perpendicular to an edge at a point,
  through an edge at an angle, parallel to a face at a point. Each kind has
  its own small mark at the plane's corner (⇡ ⇹ ∴ ∿ ⊥ ∠ ∥) and on its icon.
  Axes from a face or edge, or along X / Y / Z through a point you type.
- **Colour** - six soft colours or **Custom…** for any colour; and
  **Fade**, how see-through a body is.
- **Section View** - cut the view (not the part) to look inside; the cut
  shows as a solid face with a thick outline. **Place Plane** on the line
  puts a construction plane where the cut is (to sketch on or split with).
- **Measure** - distances and angles; pin a measurement to keep it.
- **BIM** (under More) - **Materials**: a real material for each body, which
  gives it its mass. **Technical Sheet**: the parts list with masses and the
  materials' data. **Drawings**: sheets with views, dimensions, item numbers
  and a title block.
- **Assemblies** (More → BIM, still being tried out) - how the parts move.
  The parts stay where you modelled them; a **joint** only says how two of
  them move against each other. **Add joint**, tap a face on each part, and
  the kind is read off the faces: two round faces on one axis, or two flat
  faces one above the other, make a **Hinge** (a **Screw** of the thread's
  pitch when one part is threaded - a thread's own faces can be tapped too;
  left-handed when the thread is, or switch **Left-hand** in its panel);
  two flat faces side by side, a **Slide**;
  anything else, **Fixed**. Drag a part to move it by its joint, or type its
  angle or distance; **Limits** keep it between two values; **Follows** makes
  one joint go with another by a ratio (gears); **Explode** pulls the parts
  apart. The pose is kept with the project and shown after OK; **Home** puts
  every part back where it was modelled. **Stop on contact** keeps a dragged
  part from running into another. No weight or forces.

---

## Exact sizes, variables and the numpad

- Every drag shows a **value box** by the pointer that stays when you let go:
  tap it to type. A box just opened is typed over at once (a minus stays);
  tap it again to add to what it holds. While dragging or drawing, **just type a number** - it goes
  into that box. Enter confirms. **Press on any value box and drag left or
  right** to turn the value down or up like a wheel. Units come from **Units & grid** (mm, cm, m, in, ft);
  you can also type units (`2in`, `5cm`) and maths (`40/3 + 2`).
- **Variables** are named sizes like `wall = 3`. The Variables button (under
  Measure) switches them on: a tag shows where each one acts on the model -
  ↔ a length, ∠ an angle, # a number - and follows it as the model moves.
  Tap a tag to type its value or a formula, or drag the value: the model
  follows as you go, and lines show what it's made from and what uses it.
  The line has New Variable and the whole list; tap Variables again to switch off.
  Type them into any field (`wall * 2`) or pick them from the **ƒx** menu
  next to a value. Change the variable later and everything using it updates.
  A size that follows a variable says so on the line (`od / 2 = 60 mm`).
  A move or a turn takes them too: typed into the value box by the gimbal
  (Move/Rotate of faces, an edge, a corner or a body), or picked or made new
  with the box's **ƒx**, the move follows the variable along the way it was going, and a step opened again shows it in
  the box. Dragging the gimbal again makes what it changes a plain number.
  With Variables on, its tag sits on what it moved, and the move is drawn
  from where it was to where it went.
  Formulas take `+ - * / ^`, brackets, units (`2 in + 5 mm`, feet and inches
  as `5'6"` or `1'-6"`, fractions as `3/8"` or `1 1/2"`) and `sqrt`,
  `abs`, `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `floor`, `ceil`,
  `round`, `min`, `max` - `floor(length / pitch)` is how many fit. Changing
  the project's unit changes no size: plain numbers in formulas are given
  the unit they were typed in.
- The **on-screen numpad** (Settings at the right edge, Number pad on
  screen) replaces the system keyboard for value boxes. It's on by default,
  on a computer too: there it opens beside the box, and the keyboard types
  into the box as ever. Tapping a box selects its value, so typing
  replaces it; nothing is applied until you press ↵. After the second tap of
  a line, its length box opens right away. Drag the numpad by its grip where
  you want it; double-tap the grip to put it back by the box.
  Its **ƒx** key adds + × / and a key per variable (tap one to type its
  name), and **+ New** makes a variable from the value in the box.

---

## History: change anything later

The **History** panel lists every step. Tap a step to edit it (its tool opens
with the old values). The eye switches a step off; the bin deletes it. Hover
a step to see what it works on, outlined in dashed orange. A sketch's own
steps fold out from the ▸ next to it. Tap one of them: a Move, Rotate, Scale,
Mirror or Pattern done in the sketch opens again as it was, its tool on with
the same curves picked and the same values, to change and apply (Undo puts it
back as it was); any other step opens the sketch with its curves picked. A
pattern's step stands for what it was made from: the steps that only drew
or changed that element leave the list when it is patterned. A
step that something done later rests on opens that second way too. An Edit
Freeform step (and a freeform when it is made) has its own list behind its ▸
too: what it did, in order - Move face, Turn 2 faces, Push faces, Scale 3
points, Extrude face, Add detail, Sharp edge, Delete face - the same done
again running counted (Move face ×3); tap one to open the edit again. A Move,
Push, Turn or Scale has a line of its own with how far, its angle or its factor
(Move face 5 mm, Scale 4 faces ×1.5): tapped, Edit Freeform opens at that
moment - the shape as it was just after it, the same things picked, its value
in the box (a Scale's **Uniform** or **X Y Z** on the line). Type another and
tick: the changes after it are done again on top, and the edits after it get
the same change. Not once something after it changed the cage's points (Add
detail, Extrude, an edge loop, faces deleted), nor for one that follows a
variable (change the variable): it says so. A move made before this, still
tapped, opens its value box by the line - another distance, or a variable or
formula with **ƒx** for it to follow. Select several steps (Ctrl/Shift+click)
to **group** them: fold, rename, switch all off or on, ungroup. Tick steps in
a group and **Ungroup** (beside Group) takes just them out, in their own place
in the timeline - a group they were in the middle of splits around them. If a step
can't be rebuilt after a change, it's marked and the reason is shown.

**Play** (the triangle beside the panel's title) builds the model again before
your eyes, one step at a time: each step's name is shown, and the view goes
round to where the change can be seen. It ends with one slow turn round the
finished model. The
button is *Pause* while it plays; paused, it is *Reset*, which brings the model
back as it is (Esc does too). Nothing in the project is changed by it.

**Record** (the dot beside Play, or **File → Export MP4 timelapse**) plays it
from the first step and saves it as a video: the model and each step's name,
without the panels or the grid, the app's name in the corner, 1280 × 720 (upright on a phone held upright). The time a
step takes to build is left out. The file is an MP4; a browser that can't
record MP4 saves a WebM instead. Keep the app on screen while it records.
Pause then Reset stops it and saves nothing. The dot takes two taps, like the
bins: the first turns it red and the guide text says to tap again, the second
starts the recording; a tap anywhere else calls it off. While it plays or
records, the guide text says what the buttons do.

---

## Saving, opening, exporting, printing

- Your project **saves itself** in this browser as you work, and every project
  you've worked on is **kept on this device**.
- A project you open again **shows at once**, as it was last built on this device, while it is built
  again behind (that is needed to edit it). The first time after an update of the app it is built as usual.
- **File → Open** shows them as a gallery of pictures, newest first (it also
  greets you each time the app opens): tap one to carry on with it, start a
  **New project**, or **Open file…** for any `.super` file (it joins the
  gallery); with many, the row scrolls side to side. Each card can be saved
  as a file or deleted. They live in the
  browser's storage for this site: **More → Update** keeps them, but
  clearing the site's data in the browser's settings deletes them.
- **File → Save project** downloads a `.super` file (keep it as a backup or
  move it to another device).
- **On Android**, Save project and the exports open the device's own *Save to* window where the
  browser has it (Chrome): Google Drive and the device's other places are in it. Where it has none, the
  file is downloaded as before.
- **File → Import file…** brings a STEP, STL, OBJ, 3MF, glTF, FreeCAD, BRep, IFC, DXF or SVG file into the project that is
  open (the same as More → Insert → File).
- **File → Export → STL** or **3MF** for 3D printing (3MF keeps body
  names and colours), **STEP** for other CAD programs (colours go
  with it, and a STEP file's own colours come in with its bodies),
  **Export USDZ** for AR on an iPhone or iPad and for 3D viewers. With bodies
  selected (or isolated), only those are exported (a hidden one too, when picked);
  with none selected, every body on show is, and hidden bodies are left out. On phones and tablets the
  **share mark** next to each export (and Save) sends the file straight to
  another app - mail, messages, a slicer…
- **File → Export sketch → DXF** saves a sketch's curves as a 2D drawing for
  laser cutters, CNC and drawing programs: open **Items**, tap the sketch, then
  File → Export sketch → DXF. Construction lines go on their own layer.
- **File → Export MP4 timelapse** plays History from the first step to the last
  and saves it as a video (see [History](#history-change-anything-later)).
- **File → New project** starts an empty one; the open project stays in the
  gallery.
- **More → Insert** brings in files (STEP, STL, OBJ, 3MF, glTF, FreeCAD, BRep, IFC, DXF, SVG), another
  project's parts (**Project**), and pictures to trace over (**Image on
  plane**: on the floor, front or side, its middle at the X / Y you type).
- An inserted **project** is kept together: its steps are one group in History
  and its bodies, sketches and planes one folder in Items, both named after the
  file. Its own folders are inside that folder, and its names, colours, hidden
  sketches and variables come along (a variable this project already has keeps
  this project's value). One Undo takes it all out again.
- A **FreeCAD** document (`.FCStd`) brings in the bodies on show in it as the
  exact solids FreeCAD last built, each a body by its name - without their
  history (save it from FreeCAD with *Save shapes in binary format* off, which
  is how it comes). A **BRep** file (`.brep`, `.brp`) is one such shape.
- **glTF** (`.glb`, or a `.gltf` with its data inside it) and **IFC** (a
  building model) come in as a mesh, in millimetres with Z up: an IFC's walls,
  slabs, doors and the rest together, its rooms' volumes left out. The reader
  for IFC is fetched the first time an IFC file is picked.
- A mesh (**STL**, OBJ, glTF, IFC, the meshes in a 3MF) comes in as a solid with real
  faces, so it can be worked on: every flat side is one face, whichever way
  it leans, and the round parts are truly round - a hole, a boss, a pin, a
  rounded upright corner each become one round face, at its exact size. Then
  Hole, Thread, Fillet, push/pull, Measure and joints work on it as on a part
  drawn here. Left as they came: cones (a countersink), balls, rounded rims,
  rounds of fewer than 12 sides, and sculpted or scanned shapes. A mesh put in
  before this has **Make Faces** on its body.
- A **.super** file is the whole project: every step and sketch, variables,
  saved views, names, colours, and the BIM side - materials, drawings, joints
  and the assembly's pose.

---

## Tips for phones, tablets and headsets

- **Deleting takes two taps** in Items, History and the project gallery: the
  first turns the bin red, the second deletes. It goes back by itself after 3
  seconds, or at a tap anywhere else. Delete in the tools and in a tool's
  window takes one tap (Undo brings it back).
- With a pen, fingers are ignored while the pen touches the screen.
- iPad / Android: **More → Fullscreen** gives the whole screen. On phones and
  tablets the app offers to be **installed on the home screen** (or More →
  Install app); on iPhone/iPad it's *Share → Add to Home Screen*.
- The window the app opens with has a **Full screen** button. On an iPhone,
  Apple lets only videos go full screen, not web pages: in Safari the button
  says so and how to add the app to the Home Screen, and opened from the Home
  Screen it is not offered. Since iOS 26.1 an iPhone does not give a web app on
  its Home Screen the whole screen either (a fault in iOS that Apple has
  open): the app says so once and uses the room it gets.
- Fit frames the model in the part of the screen the bars leave
  free.
- Meta Quest: open the site in the Quest browser; buttons and pick distances
  are bigger, and the numpad is on.

## Keyboard shortcuts

`S` Sketch · in a sketch: `L` line, `A` arc, `I` spline, `R` rectangle,
`C` circle, `G` polygon, `P` project, `O` offset, `T` trim, `E` extend,
`M` move, `S` scale, `V` select · outside: `E` extrude, `F` fillet,
`M` move, `N` translate, `U` union, `F2` edit freeform · `Del` delete ·
`Enter` done · `Esc` cancel / deselect · `Ctrl Z` / `Ctrl Y` undo / redo ·
`Ctrl S` save · `F` fit.

## When something doesn't work

- **A step turns red in History**: tap it to see why and change its values.
  Often a size became too big or a face it used was removed.
- **"Overlap them more"**: a union or cut that the geometry engine can't do
  reliably (two bodies only just touching) is refused instead of giving a
  wrong shape - move them so they overlap a little more.
- **An imported body won't edit**: try **Modify → Fix → Repair Body** first.
- **"Not closed" warning**: a body has a gap (open edges shown in red). A
  freeform surface without thickness is open on purpose.
- **Can't find a tool**: tools only show when they can be used - select the
  right kind of thing first (a face, an edge, a body, a region).
- **Something is hidden**: check the eyes in **Items**, and whether
  **Isolate** is on.
- **A "Working…" spinner**: the geometry engine is busy; complex steps can
  take a moment. **Stop** next to it ends the work before its next step and
  takes back the change that started it (like an undo). On a project just
  opened there is no change to take back: the steps not reached yet are rolled
  back in **History**, to build again when you remove the breakpoint.
- **A change you expected isn't there yet**: when a newer version is out,
  **More** pulses and its **Update** item says NEW. **More → Update** loads the newest
  version right away (your project is kept). The app never updates by itself.

---

## For AI assistants

This section describes the app so an assistant can explain it, guide a user
step by step, or read and write project files.

**Assistants: start at https://supergeometry.app/llms.txt** (`public/llms.txt` here), a short page written for
you: how to build a model in the person's open tab with the page's `sg` handle, one call per change
(`sg.make`, `sg.add`, `sg.change`; see `src/assist.ts`). The full reference, with the project file format and
complete examples, is https://supergeometry.app/llms-full.txt; everything both pages say is tested against the
app on every change (`tests/llms.test.ts`).

**Learning the app with an assistant:** ask it to teach you. Its course (`public/llms-teach.txt`) builds
one thing from start to finish, a desk lamp, in nine lessons: a base, a pole drawn on it, a flared hollow
shade, a freeform bulb, three feet as a pattern of holes, the head tilted, then the tilt, the wall and the
number of feet made variables, and out to the printer. You do the tapping, it says what to tap and why,
and checks what you did (`sg.now()`) before going on. Three more lessons cover what the lamp does not
need: exact sizes and constraints, Revolve, two parts that fit. The lamp as the lessons build it is
tested on every change (`tests/courselamp.test.ts`).

**People:** on a computer, the **Claude** button at the bottom right shows how to model by asking. It needs
Claude's extension for Chrome: open it beside the app, say what you want, and Claude builds the model in your
tab. The app sends nothing anywhere; the extension works in your own browser.

**What it is.** A browser-based parametric solid modeler. Geometry is
OpenCascade (via replicad) running in a Web Worker; the UI is plain DOM over a
three.js view. Units are millimetres internally; the display unit is a setting.

**Interaction model.**
- Nothing selected → the line at the bottom has every tool (one that needs a pick asks for it as it starts): Sketch, Freeform,
  Transform ▸ (Move/Rotate, Translate, Rotate Around Axis, Scale, Mirror, Patterns), Construct ▸ (planes, axes),
  Modify ▸ (Fillet, Chamfer, Shell, Offset Face, Thicken, Offset Edge, Thread, Wrap & Emboss, Fix ▸ Fill, Fill to
  Plane, Replace Face, Repair Body), Combine ▸ (Union, Subtract, Intersect, Split Body), Create ▸ (Extrude, Revolve,
  Sweep, Loft, Hole, Lip, Boss, Snap Fit, Rib), and More ▸ (Insert: images, files, projects; BIM; Section View;
  Measure; Variables; Print / Share).
- Something selected → each group lists the tools valid for it first, then
  its other tools (those ask for their own pick). The pick is dragged by
  itself or by its handle: faces an arrow (offset), edges a dot (fillet,
  inward a chamfer), bodies a gimbal (move/rotate, with Copy; its middle dot
  moves the pivot). A sketch region gets Extrude's arrow plus Revolve /
  Sweep / Loft.
- Every operation is a *feature* in History; editing a feature replays
  everything after it.
- Values: type while dragging, or tap a number on the line at the bottom (the tool's options); expressions and
  variables are accepted everywhere a number is.

**Project file (`.super`, JSON).**

```jsonc
{
  "format": "super", "version": 2, "name": "Bracket", "units": "mm",
  "variables": [{ "name": "wall", "expr": "3" }],
  "hidden": ["<item id>"], "names": { "<body id>": "My name" },
  "features": [
    { "id": "s1", "type": "sketch", "name": "Sketch 01",
      "plane": { "origin": [0,0,0], "xDir": [1,0,0], "normal": [0,0,1] },
      "entities": [{ "id": "r", "kind": "rect", "center": [0,0], "w": 40, "h": 30, "rotation": 0 }],
      "constraints": [] },
    { "id": "e1", "type": "extrude", "name": "Extrude 01",
      "source": { "kind": "profile", "sketch": "s1", "regions": [{ "c": [0,0], "a": 1200 }] },
      "distance": 20, "mode": "auto",
      "exprs": { "distance": "wall * 6" } }
  ]
}
```

- Sketch entity kinds: `line {a,b}`, `arc {a,m,b}` (through 3 points),
  `circle {center,radius}`, `ellipse`, `rect {center,w,h,rotation}`,
  `polygon {center,radius,sides,angle}`, `spline {points,closed,mode}`,
  `polyline {points,closed}`; `construction: true` marks helper geometry.
  Sketch coordinates are 2D in the sketch plane (`xDir`, and `normal × xDir`).
- A distance constraint (`type: "distance"`, `value`) ties: two points
  (`pts`, each `{e, p}`: a curve's id and `a`, `b`, `c` for a centre, `k0`,
  `k1`... for corners); a point and a line (`pts` one, `curves` the line); two
  lines; a line and a closed shape (`curves: [line, shape]`, the gap square
  across); or, with `prop: "x"` or `"y"`, a shape's centre from a side of the
  shape round it (`pts`: the side's two ends, then the centre), measured along
  X or Y only, the side kept square to that axis.
- A region reference `{c, a}` is the region's centroid and area in sketch
  coordinates (it survives small edits).
- Feature types: `sketch`, `extrude`, `revolve` (`axis`, `angle`, `travel`),
  `sweep`, `loft`, `shell`, `fillet` / `chamfer` (`edges`, `radius`),
  `boolean` (`union` / `subtract` / `intersect`; `keepTarget`, `keepTools`),
  `transform` (`move`, `scale`, `scaleXYZ`, `mirror`, `linear`, `circular`),
  `split`, `plane` (`kind`: `offset`, `mid`, `3pt`, `curve`, `perp`, `angle`,
  `parallel`), `axis`, `moveFace` (face / edge / vertex), `scaleFace`,
  `replaceFace`, `deleteGeom`, `freeform` (`cage`, `surface`, `thickness`,
  `symmetry {origin, normal}`, `follow`: points that follow a variable, each
  `{moves: [[point, x, y, z]], distance, at, key}` with `exprs`
  `follow.N.distance`), `thread`, `repair`, `import`, `image`.
- Beside `features`, the project holds `joints` (`type`: `fixed`, `hinge`,
  `slide`, `screw`; the two bodies `a` and `b`; the joint's line `origin`,
  `axis`; `min`, `max`; a screw's `pitch`; `drive {joint, ratio}`), `ground`
  (the body that stands still) and `pose {values, exploded}` (each joint's
  value by its id: degrees, or mm for a slide). They move what is shown, not
  the model.
- Faces and edges are referenced by geometry, not index:
  faces `{body, center, normal, area}`, edges `{body, mid, dir, length}`.
- `exprs` maps a field path (`"distance"`, `"op.translate.2"`) to an
  expression; it's evaluated with the project's variables on every rebuild.

**Scripting in the page.** In the browser console, `window.supergeometry` is
the running app: `supergeometry.store.doc` is the project (as above),
`supergeometry.store.commit(doc => { … })` changes it as one undoable step,
and `supergeometry.result` holds the last rebuild (`bodies`, `errors`).
