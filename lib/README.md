# SFGN Standard Component Libraries (`lib/`)

Reusable, domain-agnostic building blocks imported via SFGN external portals:

```text
"my_node":
  "kind": "group"
  "at": [960, 540]
  > <"lib/math.sfgn">"formula_card"
```

Imported child nodes are prefixed with `<my_node>><child>` so multiple instances never collide.

| Library | Component | Child Nodes |
|---|---|---|
| `lib/ui.sfgn` | `pill_badge` | `bg`, `lbl` |
| `lib/ui.sfgn` | `meter_ring` | `track`, `progress`, `readout` |
| `lib/ui.sfgn` | `callout_card` | `card_bg`, `accent_bar`, `heading` |
| `lib/math.sfgn` | `axis_xy` | `x_line`, `y_line`, `x_tick#0..#2`, `y_tick#0..#1`, `x_lbl`, `y_lbl`, `origin_dot` |
| `lib/math.sfgn` | `vector_arrow` | `shaft`, `head`, `tag` |
| `lib/math.sfgn` | `value_chip` | `box`, `lbl`, `val` |
| `lib/math.sfgn` | `formula_card` | `bg`, `title`, `expr` |
| `lib/math.sfgn` | `threshold_meter` | `track`, `fill_bar`, `thr_line`, `meter_lbl` |
| `lib/bits.sfgn` | `bit_cell` | `bg`, `val` |
| `lib/bits.sfgn` | `nibble_box` | `frame`, `bits`, `idx` |
| `lib/bits.sfgn` | `byte_strip_4` | `slot#0..#3`, `caption` |
| `lib/bits.sfgn` | `mask_gate` | `body`, `op`, `mask` |
| `lib/bits.sfgn` | `byte_field` | `field_bg`, `range`, `name` |
| `lib/charts.sfgn` | `bar_slot` | `rail`, `bar`, `lbl`, `val` |
| `lib/charts.sfgn` | `kpi_tile` | `bg`, `label`, `metric`, `delta` |
| `lib/charts.sfgn` | `spark_frame` | `frame_bg`, `grid_mid`, `curve`, `title` |
| `lib/charts.sfgn` | `compare_split` | `divider`, `left_hdr`, `right_hdr` |
| `lib/fx.sfgn` | `stage_corners` | `sc_tl_h`, `sc_tl_v`, `sc_tr_h`, `sc_tr_v`, `sc_bl_h`, `sc_bl_v`, `sc_br_h`, `sc_br_v` |
| `lib/fx.sfgn` | `corner_card` | `cc_bg`, `cc_accent`, `cc_title`, `cc_value` |
| `lib/fx.sfgn` | `crosshair_reticle` | `cr_outer`, `cr_inner`, `cr_t`, `cr_b`, `cr_l`, `cr_r`, `cr_dot` |
| `lib/fx.sfgn` | `pulse_beacon` | `pb_wave`, `pb_halo`, `pb_core` |
| `lib/fx.sfgn` | `progress_rail` | `pr_track`, `pr_fill`, `pr_thumb` |
| `lib/instruments.sfgn` | `dial_gauge` | `dg_track`, `dg_inner`, `dg_arc`, `dg_needle_arm>dg_needle`, `dg_cap`, `dg_val`, `dg_lbl` |
| `lib/instruments.sfgn` | `dual_ring_hud` | `dr_outer_rot>dr_o1..o4`, `dr_inner_rot>dr_i1..i3` |
| `lib/instruments.sfgn` | `meter_ring` | `mr_track`, `mr_prog`, `mr_val`, `mr_lbl` |
| `lib/instruments.sfgn` | `led_strip_4` | `ls_frame`, `ls_b3`, `ls_b2`, `ls_b1`, `ls_b0` |
| `lib/instruments.sfgn` | `status_pill` | `sp_bg`, `sp_dot`, `sp_lbl` |
| `lib/instruments.sfgn` | `oscilloscope_frame` | `os_bg`, `os_gx1`, `os_gx2`, `os_gy1`, `os_gy2`, `os_ax`, `os_ay`, `os_tag` |
| `lib/kinematics.sfgn` | `gyro_gimbal` | `gg_outer>gg_mid`, `gg_core` |
| `lib/kinematics.sfgn` | `radar_sweep` | `rd_bg`, `rd_r1`, `rd_r2`, `rd_ax`, `rd_ay`, `rd_arm`, `rd_hub` |
| `lib/kinematics.sfgn` | `planet_rig` | `pl_halo`, `pl_body`, `pl_spec`, `pl_tag` |
| `lib/kinematics.sfgn` | `slider_track` | `sl_rail`, `sl_active`, `sl_knob` |
| `lib/flow.sfgn` | `node_port` | `np_box`, `np_in`, `np_out`, `np_led`, `np_title`, `np_sub` |
| `lib/flow.sfgn` | `packet_orb` | `pk_halo`, `pk_core`, `pk_hot` |
| `lib/flow.sfgn` | `bus_junction` | `bj_ring`, `bj_inner`, `bj_hub` |
| `lib/flow.sfgn` | `waveform_bar` | `wb_rail`, `wb_bar` |
