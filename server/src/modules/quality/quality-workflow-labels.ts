import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Capa, CapaDocument } from './schemas/capa.schema';
import { ChangeRequest, ChangeRequestDocument } from './schemas/change-request.schema';
import { Deviation, DeviationDocument } from './schemas/deviation.schema';

// PLT-4: how deviations, CAPAs and change requests awaiting approval are named in an approver's
// task list, e.g. "DEV-QA-2026-0003 — HPLC pump pressure fluctuation". Registered into the
// platform WorkflowEntityLabelRegistry by QualityModule. Read-only; every query is tenant-scoped.
@Injectable()
export class QualityWorkflowLabels {
  constructor(
    @InjectModel(Deviation.name) private readonly deviationModel: Model<DeviationDocument>,
    @InjectModel(Capa.name) private readonly capaModel: Model<CapaDocument>,
    @InjectModel(ChangeRequest.name) private readonly changeRequestModel: Model<ChangeRequestDocument>,
  ) {}

  async deviationLabels(tenantId: string, ids: string[]): Promise<Map<string, string>> {
    const valid = validIds(ids);
    if (valid.length === 0) return new Map();
    const docs = await this.deviationModel.find({ tenantId, _id: { $in: valid } }, { deviationNumber: 1, title: 1 }).lean();
    return new Map(docs.map((doc) => [doc._id.toString(), `${doc.deviationNumber} — ${doc.title}`]));
  }

  async capaLabels(tenantId: string, ids: string[]): Promise<Map<string, string>> {
    const valid = validIds(ids);
    if (valid.length === 0) return new Map();
    const docs = await this.capaModel.find({ tenantId, _id: { $in: valid } }, { capaNumber: 1, title: 1 }).lean();
    return new Map(docs.map((doc) => [doc._id.toString(), `${doc.capaNumber} — ${doc.title}`]));
  }

  async changeRequestLabels(tenantId: string, ids: string[]): Promise<Map<string, string>> {
    const valid = validIds(ids);
    if (valid.length === 0) return new Map();
    const docs = await this.changeRequestModel.find({ tenantId, _id: { $in: valid } }, { changeNumber: 1, title: 1 }).lean();
    return new Map(docs.map((doc) => [doc._id.toString(), `${doc.changeNumber} — ${doc.title}`]));
  }
}

function validIds(ids: string[]): string[] {
  return ids.filter((id) => Types.ObjectId.isValid(id));
}
