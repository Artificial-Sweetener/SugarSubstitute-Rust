// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Compile shared image semantics and retain every dispatch resource through native retirement.
use crate::{
    GpuDevice, GpuError, GpuTile,
    batch::{Batch, Coverage},
    buffer::Buffer,
    display::DisplayTile,
    transfer::Transfer,
};
use std::{borrow::Cow, sync::Arc};
use sugarsubstitute_contracts::execution::{JobContext, MemoryClaim};
use sugarsubstitute_image_ops::{Pixel, Region, SrgbEncoder};

#[cfg(test)]
#[path = "kernel/tests.rs"]
mod tests;

pub(crate) struct Kernels {
    pipeline: wgpu::ComputePipeline,
    dummy: Arc<Buffer>,
    srgb: Arc<Buffer>,
    device: Arc<GpuDevice>,
    _memory: MemoryClaim,
}
pub(crate) struct Parameters(pub(crate) [u32; 32]);
impl Parameters {
    pub(crate) fn new(mode: u32, output: Region) -> Self {
        let mut words = [0; 32];
        words[0] = mode;
        words[16..20].copy_from_slice(&[output.x(), output.y(), output.width(), output.height()]);
        Self(words)
    }
    pub(crate) fn color(&mut self, color: Pixel) {
        self.0[20..24].copy_from_slice(&color.channels().map(f32::to_bits));
    }
    pub(crate) fn scalar(&mut self, value: f32) {
        self.0[28] = value.to_bits();
    }
}
/// Computed tile and alpha summary from the same GPU dispatch; masks can skip unreachable inputs.
pub(crate) struct Computed {
    pub(crate) tile: GpuTile,
    pub(crate) coverage: Coverage,
}
impl Kernels {
    pub(crate) fn new(device: Arc<GpuDevice>, context: &JobContext) -> Result<Self, GpuError> {
        crate::adapter::check(context)?;
        let memory = device
            .memory
            .claim(4 * 1024 * 1024)
            .map_err(|cause| GpuError::new("gpu_kernel_admission", cause))?;
        let module = device.device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("SugarSubstitute image kernels"),
            source: wgpu::ShaderSource::Wgsl(Cow::Borrowed(SOURCE)),
        });
        device.faults.check()?;
        let pipeline = device.device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("SugarSubstitute image operations"),
            layout: None,
            module: &module,
            entry_point: Some("image"),
            compilation_options: Default::default(),
            cache: None,
        });
        device.faults.check()?;
        let dummy = device.allocate(16, wgpu::BufferUsages::STORAGE, context)?;
        let table = SrgbEncoder::new(&device.memory).map_err(crate::evaluate::image_error)?;
        let srgb = device.allocate(
            table.table().len() as u64,
            wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
            context,
        )?;
        let staging = context
            .memory()
            .claim(table.table().len() as u64)
            .map_err(|cause| GpuError::new("gpu_display_table_staging", cause))?;
        let submission = device.submission(context)?;
        Transfer::upload(srgb.clone(), staging, table.table(), None, submission).retire()?;
        Ok(Self { pipeline, dummy, srgb, device, _memory: memory })
    }
    pub(crate) fn encode(
        &self,
        batch: &mut Batch,
        parameters: Parameters,
        region: Region,
        inputs: [Option<&GpuTile>; 3],
        coefficients: &[u32],
        context: &JobContext,
    ) -> Result<Computed, GpuError> {
        let (buffer, coverage) =
            self.encode_raw(batch, parameters, region, inputs, coefficients, context)?;
        Ok(Computed { tile: GpuTile { buffer, region }, coverage })
    }
    pub(crate) fn display(
        &self,
        batch: &mut Batch,
        input: &GpuTile,
        context: &JobContext,
    ) -> Result<DisplayTile, GpuError> {
        let region = input.region();
        let (buffer, _) = self.encode_raw(
            batch,
            Parameters::new(9, region),
            region,
            [Some(input), None, None],
            &[],
            context,
        )?;
        Ok(DisplayTile { buffer, region })
    }
    fn encode_raw(
        &self,
        batch: &mut Batch,
        mut parameters: Parameters,
        region: Region,
        inputs: [Option<&GpuTile>; 3],
        coefficients: &[u32],
        context: &JobContext,
    ) -> Result<(Arc<Buffer>, Coverage), GpuError> {
        crate::adapter::check(context)?;
        if region.width() > 272 || region.height() > 272 || coefficients.len() > 4096 {
            return Err(GpuError::invalid("GPU kernel exceeds bounded image workspace"));
        }
        let storage = wgpu::BufferUsages::STORAGE
            | wgpu::BufferUsages::COPY_DST
            | wgpu::BufferUsages::COPY_SRC;
        let bytes = if parameters.0[0] == 9 {
            parameters.0[2] = crate::display::row_bytes(region.width()) / 4;
            u64::from(parameters.0[2]) * u64::from(region.height()) * 4
        } else {
            region.pixels() * 16
        };
        let output = self.device.allocate(bytes, storage, context)?;
        let mut buffers: [Option<Arc<Buffer>>; 7] = std::array::from_fn(|_| None);
        for (index, input) in inputs.iter().enumerate() {
            if let Some(input) = input {
                if !Arc::ptr_eq(&input.buffer.device, &self.device) {
                    return Err(GpuError::invalid("Image inputs belong to different GPU devices"));
                }
                let r = input.region();
                parameters.0[4 + index * 4..8 + index * 4].copy_from_slice(&[
                    r.x(),
                    r.y(),
                    r.width(),
                    r.height(),
                ]);
                buffers[index + 1] = Some(input.buffer.clone());
            } else {
                buffers[index + 1] = Some(self.dummy.clone());
            }
        }
        let (slot, coverage) = batch.dispatch_status()?;
        parameters.0[1] = slot;
        let uniform =
            self.upload_words(batch, &parameters.0, wgpu::BufferUsages::UNIFORM, context)?;
        let taps = if parameters.0[0] == 9 {
            self.srgb.clone()
        } else {
            self.upload_words(
                batch,
                if coefficients.is_empty() { &[0, 0] } else { coefficients },
                wgpu::BufferUsages::STORAGE,
                context,
            )?
        };
        batch.pin(output.clone())?;
        for input in inputs.into_iter().flatten() {
            batch.pin(input.buffer.clone())?;
        }
        buffers[0] = Some(uniform);
        buffers[4] = Some(output.clone());
        buffers[5] = Some(taps);
        buffers[6] = Some(batch.status.clone());
        let entries: Vec<_> = buffers[..7]
            .iter()
            .enumerate()
            .filter_map(|(binding, buffer)| {
                buffer.as_ref().map(|buffer| wgpu::BindGroupEntry {
                    binding: binding as u32,
                    resource: buffer.raw.as_entire_binding(),
                })
            })
            .collect();
        let group = self.device.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("SugarSubstitute image operation inputs"),
            layout: &self.pipeline.get_bind_group_layout(0),
            entries: &entries,
        });
        let commands = batch.commands()?;
        {
            let mut pass = commands.begin_compute_pass(&wgpu::ComputePassDescriptor::default());
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(region.width().div_ceil(8), region.height().div_ceil(8), 1);
        }
        batch.dispatched();
        self.device.faults.check()?;
        Ok((output, coverage))
    }
    /// Copy into a wider gathered tile every pixel that up to three source tiles hold, in a
    /// single dispatch. A buffer-to-buffer copy would need one native command per row, and a
    /// halo is assembled from hundreds of rows; the GPU spends longer on those commands than on
    /// the image work.
    pub(crate) fn copy(
        &self,
        batch: &mut Batch,
        sources: [Option<&GpuTile>; 3],
        target: &GpuTile,
        context: &JobContext,
    ) -> Result<(), GpuError> {
        crate::adapter::check(context)?;
        let mut parameters = Parameters::new(12, target.region());
        for (index, source) in sources.iter().enumerate() {
            if let Some(source) = source {
                let from = source.region();
                parameters.0[4 + index * 4..8 + index * 4].copy_from_slice(&[
                    from.x(),
                    from.y(),
                    from.width(),
                    from.height(),
                ]);
                batch.pin(source.buffer.clone())?;
            }
        }
        let uniform =
            self.upload_words(batch, &parameters.0, wgpu::BufferUsages::UNIFORM, context)?;
        batch.pin(target.buffer.clone())?;
        let input = |index: usize| sources[index].map_or(&self.dummy, |source| &source.buffer);
        let buffers =
            [&uniform, input(0), input(1), input(2), &target.buffer, &self.dummy, &batch.status];
        let overlap = target.region();
        let entries = std::array::from_fn::<_, 7, _>(|binding| wgpu::BindGroupEntry {
            binding: binding as u32,
            resource: buffers[binding].raw.as_entire_binding(),
        });
        let group = self.device.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("SugarSubstitute image halo copy"),
            layout: &self.pipeline.get_bind_group_layout(0),
            entries: &entries,
        });
        let commands = batch.commands()?;
        {
            let mut pass = commands.begin_compute_pass(&wgpu::ComputePassDescriptor::default());
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(overlap.width().div_ceil(8), overlap.height().div_ceil(8), 1);
        }
        self.device.faults.check()
    }
    fn upload_words(
        &self,
        batch: &mut Batch,
        words: &[u32],
        usage: wgpu::BufferUsages,
        context: &JobContext,
    ) -> Result<Arc<Buffer>, GpuError> {
        let bytes = (words.len() * 4) as u64;
        let _encoding = context
            .memory()
            .claim(bytes)
            .map_err(|cause| GpuError::new("gpu_coefficient_encoding", cause))?;
        let mut encoded = Vec::new();
        encoded
            .try_reserve_exact(bytes as usize)
            .map_err(|cause| GpuError::new("gpu_coefficient_allocation", cause))?;
        for word in words {
            encoded.extend_from_slice(&word.to_le_bytes());
        }
        batch.upload(&encoded, usage, context)
    }
}

const SOURCE: &str = r#"// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
// Canonical linear-premultiplied image kernels; sampling coefficients come from image-ops.
struct Parameters {
    control: vec4<u32>,
    a: vec4<u32>,
    b: vec4<u32>,
    c: vec4<u32>,
    output: vec4<u32>,
    color: vec4<f32>,
    reserved: vec4<f32>,
    scalar: vec4<f32>,
}
@group(0) @binding(0) var<uniform> p: Parameters;
@group(0) @binding(1) var<storage, read> a: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> b: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> c: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> output: array<vec4<u32>>;
@group(0) @binding(5) var<storage, read> taps: array<vec2<u32>>;
@group(0) @binding(6) var<storage, read_write> status: array<atomic<u32>>;
var<workgroup> group_flags: atomic<u32>;

fn reconstructed(value: vec4<f32>) -> vec4<f32> {
    let alpha = clamp(value.a, 0.0, 1.0);
    if alpha == 0.0 { return vec4<f32>(0.0); }
    // Avoid an approximate reciprocal for the identity ratio.
    if value.a == alpha { return value; }
    return vec4<f32>(value.rgb * (alpha / value.a), alpha);
}

// Match scalar CPU taps: materialize each f32 product before the running sum.
// Canonicalizing signed zero keeps the driver from fusing the multiply and add.
fn weighted(pixel_value: vec4<f32>, weight: f32) -> vec4<f32> {
    let bits = bitcast<vec4<u32>>(pixel_value * weight);
    return bitcast<vec4<f32>>(select(bits, vec4<u32>(0u), bits == vec4<u32>(0x80000000u)));
}

fn pixel(id: vec3<u32>) -> vec4<f32> {
    let index = id.y * p.output.z + id.x;
    var value = vec4<f32>(0.0);
    switch p.control.x {
        case 0u: { value = p.color; }
        case 1u: {
            let horizontal = bitcast<f32>(taps[id.x].x);
            let vertical = bitcast<f32>(taps[id.y].y);
            value = p.color * (horizontal * vertical);
        }
        case 2u: { value = vec4<f32>(a[index].rgb * p.scalar.x, a[index].a); }
        case 3u: { value = b[index] + a[index] * (1.0 - b[index].a); }
        case 4u: { value = a[index] * b[index].a; }
        case 5u: {
            let coverage = p.scalar.x * c[index].a;
            value = a[index] * (1.0 - coverage) + b[index] * coverage;
        }
        case 6u: {
            let base = id.x * 14u;
            for (var tap = 0u; tap < taps[base].x; tap++) {
                let coefficient = taps[base + 1u + tap];
                value += weighted(a[id.y * p.a.z + coefficient.x], bitcast<f32>(coefficient.y));
            }
        }
        case 7u: {
            let base = id.y * 14u;
            for (var tap = 0u; tap < taps[base].x; tap++) {
                let coefficient = taps[base + 1u + tap];
                value += weighted(a[coefficient.x * p.a.z + id.x], bitcast<f32>(coefficient.y));
            }
            value = reconstructed(value);
        }
        case 8u: {
            value = a[taps[id.y].y * p.a.z + taps[id.x].x];
        }
        case 10u, 11u: {
            let radius = i32(taps[0].x);
            let position = vec2<i32>(p.output.xy - p.a.xy + id.xy);
            for (var tap = 0u; tap < taps[0].y; tap++) {
                var sample = position;
                if p.control.x == 10u { sample.x += i32(tap) - radius; }
                else { sample.y += i32(tap) - radius; }
                sample = clamp(sample, vec2<i32>(0), vec2<i32>(p.a.zw - vec2<u32>(1u)));
                let local = vec2<u32>(sample);
                let weight = bitcast<f32>(taps[1u + tap / 2u][tap % 2u]);
                value += a[local.y * p.a.z + local.x] * weight;
            }
            if p.control.x == 11u { value = reconstructed(value); }
        }
        default: { atomicOr(&group_flags, 1u); }
    }
    if p.control.x != 6u && p.control.x != 10u {
        if !all(abs(value) <= vec4<f32>(bitcast<f32>(0x7f7fffffu)))
            || value.a < 0.0 || value.a > 1.0
            || (value.a == 0.0 && any(value.rgb != vec3<f32>(0.0))) {
            atomicOr(&group_flags, 1u);
        }
        if value.a > 0.0 { atomicOr(&group_flags, 2u); }
    }
    return value;
}
fn srgb_channel(linear: f32) -> u32 {
    let scaled = clamp(linear, 0.0, 1.0) * 65535.0;
    let integral = floor(scaled);
    let index = u32(integral) + select(0u, 1u, scaled - integral >= 0.5);
    let word = taps[index / 8u][(index / 4u) % 2u];
    return (word >> ((index % 4u) * 8u)) & 255u;
}
fn display_pixel(index: u32) -> u32 {
    let value = a[index];
    if !all(abs(value) <= vec4<f32>(bitcast<f32>(0x7f7fffffu))) { atomicOr(&group_flags, 1u); }
    if value.a < 0.0 || value.a > 1.0 || (value.a == 0.0 && any(value.rgb != vec3<f32>(0.0))) {
        atomicOr(&group_flags, 8u);
    }
    if value.a == 1.0 {
        return 0xff000000u | (srgb_channel(value.r) << 16u) | (srgb_channel(value.g) << 8u) | srgb_channel(value.b);
    }
    if value.a <= 0.0 { return 0u; }
    // Matches the CPU encoder: straight sRGB scaled by the half-up 8-bit coverage.
    let coverage = u32(floor(value.a * 255.0 + 0.5));
    let straight = vec3<u32>(srgb_channel(value.r / value.a), srgb_channel(value.g / value.a), srgb_channel(value.b / value.a));
    let premultiplied = (straight * coverage + vec3<u32>(127u)) / vec3<u32>(255u);
    return (coverage << 24u) | (premultiplied.r << 16u) | (premultiplied.g << 8u) | premultiplied.b;
}
@compute @workgroup_size(8, 8)
fn image(@builtin(global_invocation_id) id: vec3<u32>, @builtin(local_invocation_index) local: u32) {
    if local == 0u { atomicStore(&group_flags, 0u); }
    workgroupBarrier();
    if p.control.x == 12u {
        // Halo copy: each output pixel takes its value from whichever source tile holds it, and
        // stays as it is where none does. An absent source has an empty region.
        if id.x < p.output.z && id.y < p.output.w {
            let at = p.output.xy + id.xy;
            let index = id.y * p.output.z + id.x;
            if all(at >= p.a.xy) && all(at < p.a.xy + p.a.zw) {
                output[index] = bitcast<vec4<u32>>(a[(at.y - p.a.y) * p.a.z + (at.x - p.a.x)]);
            } else if all(at >= p.b.xy) && all(at < p.b.xy + p.b.zw) {
                output[index] = bitcast<vec4<u32>>(b[(at.y - p.b.y) * p.b.z + (at.x - p.b.x)]);
            } else if all(at >= p.c.xy) && all(at < p.c.xy + p.c.zw) {
                output[index] = bitcast<vec4<u32>>(c[(at.y - p.c.y) * p.c.z + (at.x - p.c.x)]);
            }
        }
    } else if id.x < p.output.z && id.y < p.output.w {
        let index = id.y * p.output.z + id.x;
        if p.control.x == 9u {
            let destination_index = id.y * p.control.z + id.x;
            output[destination_index / 4u][destination_index % 4u] = display_pixel(index);
        } else {
            output[index] = bitcast<vec4<u32>>(pixel(id));
        }
    }
    workgroupBarrier();
    if local == 0u { atomicOr(&status[p.control.y], atomicLoad(&group_flags)); }
}
"#;
